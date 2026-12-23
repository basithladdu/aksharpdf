import * as hb from "harfbuzzjs";
import { asSeen, bidiRuns, keepBidiOrder, withoutControls } from "./bidi.js";
import { breakable } from "./breaks.js";
import { TrueType } from "./font.js";

// One entry per jsPDF document, keyed by doc.internal.
const documents = new WeakMap();

// Unicode script name -> ISO 15924 tag. A run holds one script, as HarfBuzz requires.
const SCRIPTS = Object.entries({
  Latin: "Latn", Telugu: "Telu", Devanagari: "Deva", Tamil: "Taml", Bengali: "Beng",
  Kannada: "Knda", Malayalam: "Mlym", Gujarati: "Gujr", Gurmukhi: "Guru", Oriya: "Orya",
  Sinhala: "Sinh", Greek: "Grek", Cyrillic: "Cyrl", Thai: "Thai", Lao: "Laoo",
  Khmer: "Khmr", Myanmar: "Mymr", Tibetan: "Tibt", Meetei_Mayek: "Mtei", Ol_Chiki: "Olck",
  Arabic: "Arab", Hebrew: "Hebr", Syriac: "Syrc", Thaana: "Thaa", Nko: "Nkoo", Adlam: "Adlm",
  Ethiopic: "Ethi", Chakma: "Cakm", Javanese: "Java", Grantha: "Gran", Tai_Tham: "Lana",
}).map(([name, tag]) => [new RegExp(`\\p{Script=${name}}`, "u"), tag]);
const COMMON = /[\p{Script=Common}\p{Script=Inherited}]/u;
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const fail = (message) => {
  throw new Error(`aksharpdf: ${message}`);
};
const num = (value, digits = 4) => {
  if (!Number.isFinite(value)) fail(`invalid number ${value}`);
  return String(+value.toFixed(digits) || 0);
};
const hex4 = (value) => value.toString(16).padStart(4, "0");
const utf16 = (text) => {
  let out = "";
  for (let i = 0; i < text.length; i++) out += hex4(text.charCodeAt(i));
  return out;
};

function toBytes(data) {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return fail("font data must be an ArrayBuffer or a typed array");
}

function binaryString(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  }
  return out;
}

function stateOf(doc) {
  const state = documents.get(doc.internal);
  if (!state?.fonts.size) fail("no shaped font in this document; call addShapedFont first");
  return state;
}

function ensureState(doc) {
  let state = documents.get(doc.internal);
  if (!state) {
    state = { fonts: new Map(), fallbacks: [], plainText: doc.text, enabled: false };
    documents.set(doc.internal, state);
    installEmbedder(doc, state);
  }
  return state;
}

/** Register a TrueType font for shaped text. Also usable with doc.setFont and doc.text. */
export function addShapedFont(doc, name, style, data) {
  const bytes = toBytes(data).slice();
  let file;
  try {
    file = new TrueType(bytes);
  } catch (error) {
    fail(`cannot use "${name}": ${error.message}`);
  }
  const state = ensureState(doc);
  if ([...state.fonts.values()].some((f) => f.name === name && f.style === style)) {
    fail(`"${name}" ${style} is already registered`);
  }
  const path = `aksharpdf-${name}-${style}.ttf`;
  doc.addFileToVFS(path, binaryString(bytes));
  const id = doc.addFont(path, name, style, undefined, "Identity-H");
  const face = new hb.Face(new hb.Blob(bytes));
  state.fonts.set(id, {
    id,
    name,
    style,
    file,
    entry: doc.internal.getFont(name, style),
    upem: face.upem,
    hbFont: new hb.Font(face),
    coverage: new Set(face.collectUnicodes()),
    codes: new Map(), // cluster key -> character code
    clusters: [], // clusters with the codes numGlyphs, numGlyphs + 1, ...
    shaped: new Map(), // see shapeLine
    marked: false,
  });
  return doc;
}

/** Font names to try, in order, for text that the current font does not cover. */
export function setShapedFallbacks(doc, names) {
  const state = stateOf(doc);
  for (const name of names) {
    if (![...state.fonts.values()].some((f) => f.name === name)) {
      fail(`fallback "${name}" is not registered; call addShapedFont first`);
    }
  }
  state.fallbacks = [...names];
  return doc;
}

function fontStack(doc, active = doc.getFont()) {
  const state = stateOf(doc);
  const primary = state.fonts.get(active.id);
  if (!primary) {
    fail(`the font "${active.fontName}" was not registered with addShapedFont`);
  }
  const all = [...state.fonts.values()];
  const rest = state.fallbacks.map(
    (name) =>
      all.find((f) => f.name === name && f.style === primary.style) ??
      all.find((f) => f.name === name),
  );
  return [primary, ...rest.filter((f) => f !== primary)];
}

const isMissing = (font, char) => !font.coverage.has(char.codePointAt(0)) && !IGNORABLE.test(char);
const covers = (font, text) => ![...text].some((char) => isMissing(font, char));

/** Split text into runs of one script and one font: [{ text, script, font }]. */
function itemize(text, fonts) {
  // 1. Script runs. Common and inherited characters join the run before them.
  const scripts = [];
  for (const char of text) {
    const neutral = COMMON.test(char);
    const script = neutral ? null : (SCRIPTS.find(([re]) => re.test(char))?.[1] ?? "Zyyy");
    const last = scripts.at(-1);
    if (last && (neutral || last.script === script || last.script === null)) {
      last.text += char;
      last.script ??= script;
    } else {
      scripts.push({ text: char, script });
    }
  }
  // 2. Fonts. Prefer one font for a whole word, so that a syllable is never split needlessly.
  const runs = [];
  const add = (part, script, font) => {
    const last = runs.at(-1);
    if (last && last.script === script && last.font === font) last.text += part;
    else runs.push({ text: part, script, font });
  };
  for (const run of scripts) {
    for (const word of run.text.match(/ +|[^ ]+/g)) {
      const previous = runs.at(-1)?.font;
      const order = word[0] === " " && previous ? [previous, ...fonts] : fonts;
      const font = order.find((f) => covers(f, word));
      if (font) {
        add(word, run.script, font);
        continue;
      }
      for (const { segment } of graphemes.segment(word)) {
        const partial = order.find((f) => covers(f, segment));
        if (!partial) {
          const missing = [...segment].filter((c) => fonts.every((f) => isMissing(f, c)));
          const codes = (missing.length ? missing : [...segment]).map(
            (c) => `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`,
          );
          fail(`no registered font covers ${codes.join(" ")}; add one with setShapedFallbacks`);
        }
        add(segment, run.script, partial);
      }
    }
  }
  return runs;
}

/** Shape one run. Returns clusters in visual order, left to right on the page. */
function shapeRun({ text, script, font }, rtl = false) {
  const buffer = new hb.Buffer();
  buffer.addText(text);
  if (script && script !== "Zyyy") buffer.setScript(script);
  buffer.setDirection(rtl ? hb.Direction.RTL : hb.Direction.LTR);
  buffer.guessSegmentProperties(); // fills in only what is still unset
  buffer.setFlags(hb.BufferFlag.REMOVE_DEFAULT_IGNORABLES);
  hb.shape(font.hbFont, buffer);
  const infos = buffer.getGlyphInfos();
  const positions = buffer.getGlyphPositions();
  const clusters = [];
  infos.forEach((info, i) => {
    if (clusters.at(-1)?.start !== info.cluster) {
      const safe = !(info.flags & hb.GlyphFlag.UNSAFE_TO_BREAK);
      clusters.push({ start: info.cluster, font, parts: [], advance: 0, safe });
    }
    const cluster = clusters.at(-1);
    const { xOffset, yOffset, xAdvance } = positions[i];
    cluster.parts.push({ id: info.codepoint, x: cluster.advance + xOffset, y: yOffset });
    cluster.advance += xAdvance;
  });
  logical(clusters).forEach((cluster, i, all) => {
    // Characters that left no glyph (ZWJ, ZWNJ) stay with the cluster before them.
    cluster.text = text.slice(i ? cluster.start : 0, all[i + 1]?.start ?? text.length);
    cluster.rtl = rtl;
  });
  return clusters;
}

/** Clusters in reading order. */
const logical = (clusters) => [...clusters].sort((a, b) => a.start - b.start);

function checkText(text) {
  if (typeof text !== "string") fail("text must be a string");
  return text.replace(/\t/g, " ");
}

/**
 * Shape a line. Returns clusters in visual order; `start` is their place in the line. Results are
 * kept, because wrapping and tables measure the same text many times.
 */
function shapeLine(line, fonts) {
  const { shaped } = fonts[0];
  const key = `${fonts.map((font) => font.id).join()}:${line}`;
  let clusters = shaped.get(key);
  if (!clusters) {
    clusters = bidiRuns(line).flatMap(({ text, start, rtl }) => {
      let at = start;
      const runs = itemize(text, fonts).map((run) => {
        const part = shapeRun(run, rtl);
        for (const cluster of part) cluster.start += at;
        at += run.text.length;
        return part;
      });
      return (rtl ? runs.reverse() : runs).flat();
    });
    if (shaped.size >= 5000) shaped.clear();
    shaped.set(key, clusters);
  }
  return clusters;
}

const NEWLINE = /\r\n|\r|\n/;

/** Width in ems, as doc.getStringUnitWidth gives it. */
function emWidth(doc, clusters, fontSize = doc.getFontSize(), charSpace = doc.getCharSpace()) {
  const spacing = (charSpace * doc.internal.scaleFactor * Math.max(0, clusters.length - 1)) / fontSize;
  return clusters.reduce((sum, c) => sum + c.advance / c.font.upem, 0) + spacing;
}

/** Font size in the unit that x and y use. */
const userSize = (doc) => doc.getFontSize() / doc.internal.scaleFactor;

/** Width of the text in document units; the widest line if it has line breaks. */
export function getShapedTextWidth(doc, text) {
  const fonts = fontStack(doc);
  const widths = checkText(text)
    .split(NEWLINE)
    .map((line) => emWidth(doc, shapeLine(line, fonts)));
  return Math.max(...widths) * userSize(doc);
}

/** Cut a word that is wider than `limit` where HarfBuzz says that both parts keep their shapes. */
function breakWord(word, fonts, widthOf, limit) {
  const pieces = [];
  let piece = "";
  let part = "";
  for (const cluster of [...logical(shapeLine(word, fonts)), null]) {
    // `part` is the text since the last safe place to break.
    if (part && (!cluster || cluster.safe)) {
      if (piece && widthOf(piece + part) > limit) {
        pieces.push(piece);
        piece = "";
      }
      piece += part;
      part = "";
    }
    if (cluster) part += cluster.text;
  }
  return [...pieces, piece];
}

/** Greedy wrap. `limit` and the result of `widthOf` are in ems. */
function wrap(paragraph, fonts, widthOf, limit, breakWords) {
  const lines = [];
  let line = null;
  for (const [, spaces, word] of breakable(paragraph)) {
    const candidate = (line ?? "") + spaces + word;
    if (widthOf(candidate) <= limit) {
      line = candidate;
      continue;
    }
    if (line !== null) lines.push(line);
    line = line === null ? candidate : word;
    if (breakWords && widthOf(line) > limit) {
      const pieces = breakWord(line, fonts, widthOf, limit);
      line = pieces.pop();
      lines.push(...pieces);
    }
  }
  lines.push(line ?? "");
  return keepBidiOrder(paragraph, lines);
}

/**
 * Wrap text to maxWidth. Lines break at U+0020 spaces, at newlines and at the places that breaks.js
 * finds in scripts written without spaces. A single word that is
 * wider than maxWidth stays whole on its own line.
 */
export function splitShapedText(doc, text, maxWidth) {
  if (!(maxWidth > 0)) fail("maxWidth must be a positive number");
  const fonts = fontStack(doc);
  const widthOf = (line) => emWidth(doc, shapeLine(line, fonts));
  const limit = maxWidth / userSize(doc) + 1e-9;
  return checkText(text)
    .split(NEWLINE)
    .flatMap((paragraph) => wrap(paragraph, fonts, widthOf, limit, false));
}

/** The character code that stands for this cluster: one new glyph with one exact text. */
function codeFor({ font, parts, advance, text: source, rtl }) {
  // Readers rebuild right-to-left lines by reversing the characters they find from left to right,
  // so a right-to-left cluster is stored as it looks: reversed, with mirrored brackets.
  const text = rtl ? asSeen(source) : withoutControls(source);
  const key = JSON.stringify([text, advance, parts.map(({ id, x, y }) => [id, x, y])]);
  let code = font.codes.get(key);
  if (code === undefined) {
    code = font.file.numGlyphs + font.clusters.length;
    if (code > 0xfffe) fail(`"${font.name}" ran out of glyph codes in this document`);
    font.codes.set(key, code);
    font.clusters.push({ parts, advance, text });
  }
  return code;
}

/**
 * Ask jsPDF for an empty string and take back what it wrote. This gives the text colour (any
 * colour space) and rendering mode exactly as jsPDF holds them, and marks the font as used.
 */
function captureTextState(doc) {
  const page = doc.internal.pages[doc.internal.getCurrentPageInfo().pageNumber];
  const before = page.length;
  stateOf(doc).plainText.call(doc, [""], 0, 0); // a plain "" returns early
  const written = page.splice(before).join("\n");
  const match = /TL\n([^\n]+)\n/.exec(written);
  if (!match) fail("this jsPDF version writes text in an unknown way");
  return { color: match[1], mode: /^\d Tr$/m.exec(written)?.[0] ?? "0 Tr" };
}

function markUsed(doc, font) {
  if (font.marked) return;
  const active = doc.getFont();
  doc.setFont(font.name, font.style);
  captureTextState(doc);
  doc.setFont(active.fontName, active.fontStyle);
  font.marked = true;
}

/** Group clusters into words. The spaces after a word belong to it: PDFium drops them otherwise. */
function splitWords(clusters) {
  const words = [];
  clusters.forEach((cluster, i) => {
    const starts = !cluster.text.startsWith(" ") && clusters[i - 1]?.text.startsWith(" ");
    if (i === 0 || starts) words.push([]);
    words.at(-1).push(cluster);
  });
  return words;
}

/**
 * Draw shaped text at the baseline (x, y). Options: maxWidth, align ("left"|"center"|"right") and
 * angle (degrees, counter-clockwise around x, y).
 */
export function drawShapedText(doc, text, x, y, options = {}) {
  const { maxWidth, align = "left", angle = 0, ...unknown } = options;
  if (Object.keys(unknown).length) fail(`unsupported option: ${Object.keys(unknown).join(", ")}`);
  if (!["left", "center", "right"].includes(align)) fail(`unsupported align "${align}"`);
  if (!Number.isFinite(x) || !Number.isFinite(y)) fail("x and y must be numbers");
  if (!Number.isFinite(angle)) fail("angle must be a number of degrees");
  if (doc.getR2L()) fail("setR2L(true) is not supported");

  const fonts = fontStack(doc);
  const lines =
    maxWidth === undefined ? checkText(text).split(NEWLINE) : splitShapedText(doc, text, maxWidth);
  drawLines(doc, lines, fonts, x, y, align, angle);
  return doc;
}

function drawLines(doc, lines, fonts, x, y, align, angle) {
  // Shape everything first, so that an error leaves the page unchanged.
  const shaped = lines.map((line) => shapeLine(line, fonts));

  if (doc.getCharSpace() && shaped.flat().some((cluster) => cluster.rtl)) {
    fail("character spacing is not supported with right-to-left text");
  }

  const { color, mode } = captureTextState(doc);
  const { getHorizontalCoordinate: toX, getVerticalCoordinate: toY, scaleFactor } = doc.internal;
  const advanced = doc.isAdvancedAPI();
  const size = advanced ? userSize(doc) : doc.getFontSize();
  const flip = advanced ? -1 : 1; // the advanced API uses a y-down coordinate system
  const spacing = doc.getCharSpace() * (advanced ? 1 : scaleFactor);
  const leading = size * doc.getLineHeightFactor();
  const cos = Math.cos((angle * Math.PI) / 180);
  const sin = Math.sin((angle * Math.PI) / 180);
  const matrix = [cos, flip * sin, -sin, flip * cos].map((value) => num(value, 6)).join(" ");
  const ops = [];

  shaped.forEach((clusters, index) => {
    if (!clusters.length) return;
    const shift = { left: 0, center: 0.5, right: 1 }[align] * emWidth(doc, clusters) * size;
    const down = index * leading;
    const left = toX(x) - shift * cos + down * sin;
    const base = toY(y) - flip * (shift * sin + down * cos);
    ops.push(`${matrix} ${num(left)} ${num(base)} Tm`);
    let current = null;
    for (const word of splitWords(clusters)) {
      // ToUnicode already gives the exact text. The span also keeps readers that sort characters
      // by position (Xpdf) from mixing up neighbouring conjuncts. Right-to-left words get no span:
      // readers reverse what they find on the page, and would reverse a span too.
      const span = word.some((c) => c.text.length > 1) && !word.some((c) => c.rtl);
      const actual = span && utf16(withoutControls(word.map((cluster) => cluster.text).join("")));
      if (span) ops.push(`/Span <</ActualText <feff${actual}>>> BDC`);
      for (let i = 0; i < word.length; ) {
        const { font } = word[i];
        if (font !== current) ops.push(`/${font.id} ${num(size)} Tf`);
        current = font;
        markUsed(doc, font);
        let codes = "";
        for (; word[i]?.font === font; i++) codes += hex4(codeFor(word[i]));
        ops.push(`<${codes}> Tj`);
      }
      if (span) ops.push("EMC");
    }
  });
  if (ops.length) {
    doc.internal.write(`q\nBT\n${color}\n${mode} ${num(spacing)} Tc 0 Tw 100 Tz 0 Ts\n${ops.join("\n")}\nET\nQ`);
  }
}

/**
 * Opt in, for one document: doc.text, getTextWidth, getStringUnitWidth and splitTextToSize shape
 * their text when the font in use was registered with addShapedFont. With any other font the call
 * goes to jsPDF untouched. This is what makes jspdf-autotable and similar plugins work.
 */
export function enableShapedText(doc) {
  const state = ensureState(doc);
  if (state.enabled) return doc;
  state.enabled = true;
  const plain = { getStringUnitWidth: doc.getStringUnitWidth, splitTextToSize: doc.splitTextToSize };
  const isShaped = (font) => state.fonts.has(font?.id);
  const listOf = (text) => (Array.isArray(text) ? text : [text]).map(String);

  doc.text = function (text, x, y, options, ...rest) {
    if (!isShaped(doc.getFont())) return state.plainText.apply(this, arguments);
    if (typeof text === "number" && typeof x === "number" && typeof y !== "number") {
      fail("use the argument order text(text, x, y, options) with a shaped font");
    }
    if (rest.some((value) => value != null) || (options != null && typeof options !== "object")) {
      fail("pass align and angle in an options object with a shaped font");
    }
    if (text == null) fail("text must be a string or an array of strings");
    // jsPDF's bidi switches do nothing to left-to-right text, and jspdf-autotable always sends them.
    const given = Object.entries(options ?? {}).filter(
      ([key, value]) =>
        value !== undefined &&
        !/^is(InputVisual|OutputVisual|SymmetricSwapping)$/.test(key) &&
        !(value === false && /^is(Input|Output)Rtl$/.test(key)),
    );
    const { maxWidth, ...others } = Object.fromEntries(given);
    const lines = maxWidth > 0 ? doc.splitTextToSize(text, maxWidth) : listOf(text);
    return drawShapedText(doc, lines.join("\n"), x, y, others);
  };

  // doc.getTextWidth and doc.getTextDimensions call this one.
  doc.getStringUnitWidth = function (text, options) {
    const font = options?.font ?? doc.getFont();
    if (!isShaped(font)) return plain.getStringUnitWidth.apply(this, arguments);
    const clusters = shapeLine(checkText(String(text)).replace(/[\r\n]+/g, " "), fontStack(doc, font));
    return emWidth(doc, clusters, options?.fontSize, options?.charSpace);
  };

  doc.splitTextToSize = function (text, maxWidth, options = {}) {
    const font = doc.internal.getFont(options.fontName, options.fontStyle);
    if (!isShaped(font)) return plain.splitTextToSize.apply(this, arguments);
    if (options.textIndent || options.lineIndent) fail("textIndent and lineIndent are not supported");
    const fonts = fontStack(doc, font);
    const fontSize = options.fontSize || doc.getFontSize();
    const widthOf = (line) => emWidth(doc, shapeLine(line, fonts), fontSize);
    const limit = (maxWidth * doc.internal.scaleFactor) / fontSize + 1e-9;
    return listOf(text)
      .flatMap((part) => checkText(part).split(NEWLINE))
      .flatMap((paragraph) => wrap(paragraph, fonts, widthOf, limit, true));
  };
  return doc;
}

/**
 * jsPDF maps each glyph to one UTF-16 unit, which cannot describe an Indic cluster, so we write the
 * font objects of our fonts ourselves. Codes below numGlyphs keep jsPDF's meaning (code = glyph ID),
 * so doc.text still works with the same font. Codes from numGlyphs up are shaped clusters.
 */
function installEmbedder(doc, state) {
  const { events } = doc.internal;
  const byEntry = (entry) => [...state.fonts.values()].find((f) => f.entry === entry);
  const setEncoding = (value) => {
    for (const font of state.fonts.values()) font.entry.encoding = value;
  };
  // While fonts are written, this name keeps jsPDF's own Identity-H writer away from our fonts.
  events.subscribe("buildDocument", () => setEncoding("aksharpdf"));
  events.subscribe("postPutResources", () => setEncoding("Identity-H"));
  events.subscribe("putFont", ({ font: entry, out, newObject, putStream }) => {
    const font = byEntry(entry);
    if (font) writeFont(doc, font, out, newObject, putStream);
  });
}

function writeFont(doc, font, out, newObject, putStream) {
  const { entry, file, clusters } = font;
  const meta = entry.metadata;
  const stream = (data, addLength1) => {
    const objectId = newObject();
    putStream({ data, addLength1, objectId });
    out("endobj");
    return objectId;
  };
  const object = (body) => {
    const objectId = newObject();
    out(`<<${body(objectId)}>>`);
    out("endobj");
    return objectId;
  };

  const used = [...new Set(meta.glyIdsUsed)].sort((a, b) => a - b);
  const fontFile = stream(binaryString(file.subset(used, clusters)), true);

  const texts = [
    ...Object.entries(meta.toUnicode).map(([code, unit]) => [+code, hex4(unit)]),
    ...clusters.map(({ text }, i) => [file.numGlyphs + i, utf16(text)]),
  ];
  const chars = [];
  for (let i = 0; i < texts.length; i += 100) {
    const part = texts.slice(i, i + 100);
    chars.push(`${part.length} beginbfchar`);
    for (const [code, text] of part) chars.push(`<${hex4(code)}> <${text}>`);
    chars.push("endbfchar");
  }
  const toUnicode = stream(
    [
      "/CIDInit /ProcSet findresource begin", "12 dict begin", "begincmap",
      "/CIDSystemInfo <</Registry (Adobe) /Ordering (UCS) /Supplement 0>> def",
      "/CMapName /Adobe-Identity-UCS def", "/CMapType 2 def",
      "1 begincodespacerange", "<0000> <ffff>", "endcodespacerange",
      ...chars,
      "endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end",
    ].join("\n"),
  );

  const width = (advance) => num((advance * 1000) / font.upem);
  const widths = used.map((glyph) => `${glyph} [${width(file.advance(glyph))}]`);
  if (clusters.length) {
    widths.push(`${file.numGlyphs} [${clusters.map((c) => width(c.advance)).join(" ")}]`);
  }
  const name = subsetTag(clusters, used) + entry.fontName.replace(/[^A-Za-z0-9_-]/g, "");
  const descriptor = object(
    () =>
      `/Type /FontDescriptor /FontName /${name} /FontFile2 ${fontFile} 0 R /FontBBox [${meta.bbox.join(" ")}] ` +
      `/Flags 4 /StemV ${meta.stemV} /ItalicAngle ${meta.italicAngle} /Ascent ${meta.ascender} ` +
      `/Descent ${meta.decender} /CapHeight ${meta.capHeight}`,
  );
  const descendant = object((objectId) => {
    // Strings are encrypted per object in protected files.
    const encrypt = doc.internal.getEncryptor(objectId);
    const string = (value) => `<${[...encrypt(value)].map((c) => hex4(c.charCodeAt(0)).slice(2)).join("")}>`;
    return (
      `/Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /FontDescriptor ${descriptor} 0 R ` +
      `/CIDSystemInfo <</Registry ${string("Adobe")} /Ordering ${string("Identity")} /Supplement 0>> ` +
      `/W [${widths.join(" ")}] /DW 1000 /CIDToGIDMap /Identity`
    );
  });
  entry.objectNumber = object(
    () =>
      `/Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H ` +
      `/DescendantFonts [${descendant} 0 R] /ToUnicode ${toUnicode} 0 R`,
  );
  entry.isAlreadyPutted = true;
}

/** Six capital letters and "+", as the PDF format asks of a subset font name. */
function subsetTag(clusters, used) {
  const ids = [...used, ...clusters.flatMap(({ parts }) => parts.map(({ id }) => id))];
  let hash = ids.reduce((h, id) => (h * 31 + id) % 308915776, 7); // 26 ** 6
  let tag = "";
  for (let i = 0; i < 6; i++) {
    tag += String.fromCharCode(65 + (hash % 26));
    hash = Math.floor(hash / 26);
  }
  return `${tag}+`;
}

/** Add the functions above as methods on every jsPDF document created afterwards. */
export function install(jsPDF) {
  const api = { enableShapedText, addShapedFont, setShapedFallbacks, getShapedTextWidth, splitShapedText };
  for (const [name, fn] of Object.entries({ ...api, shapedText: drawShapedText })) {
    jsPDF.API[name] = function (...args) {
      return fn(this, ...args);
    };
  }
  return jsPDF;
}
