// Reads a TrueType font and writes a subset of it with extra glyphs, each one a shaped cluster.

const REQUIRED = ["head", "hhea", "hmtx", "maxp", "loca", "glyf"];
const ARGS_ARE_WORDS = 0x0001;
const ARGS_ARE_XY = 0x0002;
const HAS_SCALE = 0x0008;
const MORE_COMPONENTS = 0x0020;
const HAS_XY_SCALE = 0x0040;
const HAS_TWO_BY_TWO = 0x0080;
const HAS_INSTRUCTIONS = 0x0100;

const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export class TrueType {
  constructor(bytes) {
    const view = viewOf(bytes);
    if (bytes.length < 12 || view.getUint32(0) !== 0x00010000) {
      throw new Error("not a TrueType (.ttf) font; OTF/CFF, WOFF, WOFF2 and TTC are unsupported");
    }
    this.tables = {};
    for (let i = 0; i < view.getUint16(4); i++) {
      const at = 12 + 16 * i;
      const tag = String.fromCharCode(...bytes.subarray(at, at + 4));
      const start = view.getUint32(at + 8);
      this.tables[tag] = bytes.subarray(start, start + view.getUint32(at + 12));
    }
    for (const tag of REQUIRED) if (!this.tables[tag]) throw new Error(`font has no ${tag} table`);
    this.numGlyphs = viewOf(this.tables.maxp).getUint16(4);
    this.longLoca = viewOf(this.tables.head).getInt16(50) === 1;
    this.numMetrics = viewOf(this.tables.hhea).getUint16(34);
  }

  /** Raw outline data; empty for a blank glyph. */
  outline(glyph) {
    const loca = viewOf(this.tables.loca);
    const at = (i) => (this.longLoca ? loca.getUint32(4 * i) : 2 * loca.getUint16(2 * i));
    return this.tables.glyf.subarray(at(glyph), at(glyph + 1));
  }

  advance(glyph) {
    return viewOf(this.tables.hmtx).getUint16(4 * Math.min(glyph, this.numMetrics - 1));
  }

  /** Component records of a composite outline: [{ at, glyph, end, flags }]. */
  static components(outline) {
    const list = [];
    if (!outline.length || viewOf(outline).getInt16(0) >= 0) return list;
    const view = viewOf(outline);
    let at = 10;
    let flags;
    do {
      flags = view.getUint16(at);
      let end = at + (flags & ARGS_ARE_WORDS ? 8 : 6);
      if (flags & HAS_SCALE) end += 2;
      else if (flags & HAS_XY_SCALE) end += 4;
      else if (flags & HAS_TWO_BY_TWO) end += 8;
      list.push({ at, glyph: view.getUint16(at + 2), end, flags });
      at = end;
    } while (flags & MORE_COMPONENTS);
    return list;
  }

  /** The outline without hinting programs, which need tables that the subset does not carry. */
  static unhinted(outline) {
    if (!outline.length) return outline;
    const contours = viewOf(outline).getInt16(0);
    if (contours < 0) {
      const parts = TrueType.components(outline);
      const copy = outline.slice(0, parts.at(-1).end);
      for (const { at, flags } of parts) viewOf(copy).setUint16(at, flags & ~HAS_INSTRUCTIONS);
      return copy;
    }
    const at = 10 + 2 * contours;
    const skip = viewOf(outline).getUint16(at);
    const copy = new Uint8Array(outline.length - skip);
    copy.set(outline.subarray(0, at));
    copy.set(outline.subarray(at + 2 + skip), at + 2);
    return copy;
  }

  /** One composite outline that places glyphs at offsets: parts = [{ id, x, y }] in font units. */
  compose(parts) {
    const inked = parts.filter(({ id }) => this.outline(id).length);
    if (!inked.length) return new Uint8Array(0);
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    const out = new Uint8Array(10 + 8 * inked.length);
    const view = viewOf(out);
    inked.forEach(({ id, x, y }, i) => {
      const source = viewOf(this.outline(id));
      box[0] = Math.min(box[0], source.getInt16(2) + x);
      box[1] = Math.min(box[1], source.getInt16(4) + y);
      box[2] = Math.max(box[2], source.getInt16(6) + x);
      box[3] = Math.max(box[3], source.getInt16(8) + y);
      const more = i < inked.length - 1 ? MORE_COMPONENTS : 0;
      [ARGS_ARE_WORDS | ARGS_ARE_XY | more, id, x, y].forEach((value, n) => {
        view.setInt16(10 + 8 * i + 2 * n, value);
      });
    });
    [-1, ...box].forEach((value, n) => view.setInt16(2 * n, value));
    return out;
  }

  /**
   * Font file with the used glyphs at their own IDs and one new glyph per cluster after them.
   * clusters = [{ parts: [{ id, x, y }], advance }], in font units.
   */
  subset(used, clusters) {
    const keep = new Set([0]);
    const visit = (glyph) => {
      if (keep.has(glyph) && glyph !== 0) return;
      keep.add(glyph);
      for (const part of TrueType.components(this.outline(glyph))) visit(part.glyph);
    };
    [0, ...used, ...clusters.flatMap(({ parts }) => parts.map(({ id }) => id))].forEach(visit);

    const total = this.numGlyphs + clusters.length;
    const outlines = [];
    const hmtx = new Uint8Array(4 * total);
    const loca = new Uint8Array(4 * (total + 1));
    let size = 0;
    for (let glyph = 0; glyph < total; glyph++) {
      const cluster = clusters[glyph - this.numGlyphs];
      let outline = new Uint8Array(0);
      if (cluster) outline = this.compose(cluster.parts);
      else if (keep.has(glyph)) outline = TrueType.unhinted(this.outline(glyph));
      viewOf(hmtx).setUint16(4 * glyph, cluster ? cluster.advance : this.advance(glyph));
      if (outline.length) viewOf(hmtx).setInt16(4 * glyph + 2, viewOf(outline).getInt16(2));
      outlines.push(outline);
      size += (outline.length + 3) & ~3;
      viewOf(loca).setUint32(4 * (glyph + 1), size);
    }
    const glyf = new Uint8Array(size);
    outlines.forEach((outline, i) => glyf.set(outline, viewOf(loca).getUint32(4 * i)));

    const head = this.tables.head.slice();
    viewOf(head).setUint32(8, 0); // checkSumAdjustment; PDF readers ignore it
    viewOf(head).setInt16(50, 1);
    const hhea = this.tables.hhea.slice();
    viewOf(hhea).setUint16(34, total);
    const maxp = this.tables.maxp.slice();
    const limits = viewOf(maxp);
    limits.setUint16(4, total);
    if (maxp.length >= 32) {
      const most = Math.max(1, ...clusters.map(({ parts }) => parts.length));
      // Upper bounds: a cluster holds at most `most` glyphs of the original limits.
      const [points, outlinesMax] = [limits.getUint16(6), limits.getUint16(8)];
      const cap = (value) => Math.min(0xffff, value);
      limits.setUint16(10, cap(Math.max(points, limits.getUint16(10)) * most));
      limits.setUint16(12, cap(Math.max(outlinesMax, limits.getUint16(12)) * most));
      limits.setUint16(26, 0);
      limits.setUint16(28, Math.max(most, limits.getUint16(28)));
      limits.setUint16(30, limits.getUint16(30) + 1);
    }
    return pack({ glyf, head, hhea, hmtx, loca, maxp });
  }
}

function pack(tables) {
  const tags = Object.keys(tables).sort();
  const pad = (n) => (n + 3) & ~3;
  let offset = 12 + 16 * tags.length;
  const out = new Uint8Array(tags.reduce((sum, tag) => sum + pad(tables[tag].length), offset));
  const view = viewOf(out);
  const power = Math.floor(Math.log2(tags.length));
  view.setUint32(0, 0x00010000);
  view.setUint16(4, tags.length);
  view.setUint16(6, 16 << power);
  view.setUint16(8, power);
  view.setUint16(10, 16 * tags.length - (16 << power));
  tags.forEach((tag, i) => {
    const data = tables[tag];
    out.set(data, offset);
    let sum = 0;
    for (let at = offset; at < offset + pad(data.length); at += 4) sum = (sum + view.getUint32(at)) >>> 0;
    const at = 12 + 16 * i;
    [...tag].forEach((c, n) => view.setUint8(at + n, c.charCodeAt(0)));
    view.setUint32(at + 4, sum);
    view.setUint32(at + 8, offset);
    view.setUint32(at + 12, data.length);
    offset += pad(data.length);
  });
  return out;
}
