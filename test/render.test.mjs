// Drawing, checked with MuPDF. The reference line is laid out by MuPDF's own HTML engine.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { drawShapedText, getShapedTextWidth, setShapedFallbacks } from "../src/index.js";
import { SAMPLES, fontFile, makeDoc, python, save } from "./helpers.mjs";

const near = (a, b, tolerance = 0.6) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${a} is not within ${tolerance} of ${b}`);

describe("drawing", { concurrency: 4 }, () => {
  for (const [name, text] of Object.entries(SAMPLES)) {
    test(`${name}: drawing matches the reference; plain doc.text does not`, async () => {
      const mismatch = async (draw) => {
        const doc = makeDoc([name]);
        doc.setFontSize(20);
        draw(doc);
        return (await python("compare", save(doc), fontFile(name), text, "20")).mismatch;
      };
      const shaped = await mismatch((doc) => drawShapedText(doc, text, 20, 60));
      const plain = await mismatch((doc) => doc.text(text, 20, 60));
      console.log(`  ${name}: mismatch shaped ${(100 * shaped).toFixed(2)}%, plain ${(100 * plain).toFixed(2)}%`);
      assert.ok(shaped < 0.01, `shaped mismatch ${shaped}`);
      assert.ok(plain > 0.1, `plain mismatch ${plain}`);
    });
  }

  test("align, size, unit and colour follow jsPDF", async () => {
    const text = "ప్రశ్నపత్రం";
    const box = async (draw, options) => {
      const doc = makeDoc(["NotoSansTelugu"], options);
      doc.setFontSize(30).setTextColor(255, 0, 0);
      const width = getShapedTextWidth(doc, text) * doc.internal.scaleFactor;
      draw(doc);
      return { width, ...(await python("inkbox", save(doc))) };
    };
    const left = await box((doc) => drawShapedText(doc, text, 300, 100));
    const center = await box((doc) => drawShapedText(doc, text, 300, 100, { align: "center" }));
    const right = await box((doc) => drawShapedText(doc, text, 300, 100, { align: "right" }));
    assert.deepEqual(left.color, [255, 0, 0]);
    near(left.box[0] - center.box[0], left.width / 2);
    near(left.box[0] - right.box[0], left.width);
    near(right.box[2], 300, 3);
    const k = 72 / 25.4;
    const mm = await box((doc) => drawShapedText(doc, text, 300 / k, 100 / k), { unit: "mm", format: [560 / k, 420 / k] });
    mm.box.forEach((value, i) => near(value, left.box[i]));
    const advanced = await box((doc) => doc.advancedAPI((d) => drawShapedText(d, text, 300, 100)));
    advanced.box.forEach((value, i) => near(value, left.box[i]));
  });

  test("angle turns around x, y like jsPDF, and also with align and several lines", async () => {
    const matrixOf = (doc) => doc.internal.pages[1].join("\n").match(/^(?:\S+ ){6}(?=Tm)/m)[0].trim().split(" ").map(Number);
    for (const angle of [30, 90, -45]) {
      for (const advanced of [false, true]) {
        const [ours, theirs] = [drawShapedText, (doc, ...args) => doc.text(...args)].map((draw) => {
          const doc = makeDoc(["NotoSans"], { unit: "mm" });
          const go = () => draw(doc, "Angle", 50, 60, { angle });
          if (advanced) doc.advancedAPI(go);
          else go();
          return matrixOf(doc);
        });
        ours.forEach((value, i) => near(value, theirs[i], 0.01));
      }
    }
    const inkOf = async (options) => {
      const doc = makeDoc(["NotoSansTelugu"]);
      doc.setFontSize(20);
      drawShapedText(doc, "ప్రశ్నపత్రం\nక్షేత్రం", 250, 200, options);
      return (await python("inkbox", save(doc))).box;
    };
    for (const align of ["left", "center", "right"]) {
      const [x0, y0, x1, y1] = await inkOf({ align });
      const turned = await inkOf({ align, angle: 90 });
      // A quarter turn takes (dx, dy) from the anchor to (dy, -dx).
      const expected = [250 + y0 - 200, 200 - (x1 - 250), 250 + y1 - 200, 200 - (x0 - 250)];
      turned.forEach((value, i) => near(value, expected[i]));
    }
  });

  test("CMYK colour, character spacing and wrapped line height follow jsPDF", async () => {
    const doc = makeDoc(["NotoSansDevanagari"]);
    doc.setFontSize(20).setTextColor(0, 1, 1, 0).setLineHeightFactor(1.5);
    const plain = getShapedTextWidth(doc, "कमल");
    doc.setCharSpace(3);
    near(getShapedTextWidth(doc, "कमल"), plain + 6, 1e-6);
    drawShapedText(doc, "कमल कमल", 50, 100, { maxWidth: 80 });
    assert.match(doc.internal.pages[1].at(-1), /\n0\.? 1\.? 1\.? 0\.? k\n/);
    const [rows] = await python("spans", save(doc));
    const ys = [...new Set(rows.map((row) => Math.round(row.origin[1])))];
    assert.deepEqual(ys, [100, 130]);
  });

  test("several fonts and pages: one subset each, holding only the glyphs in use", async () => {
    const names = Object.keys(SAMPLES);
    const doc = makeDoc([...names, "NotoSans"], { putOnlyUsedFonts: true });
    setShapedFallbacks(doc, ["NotoSans"]);
    names.forEach((name, i) => {
      if (i) doc.addPage();
      doc.setFont(name, "normal");
      drawShapedText(doc, `${SAMPLES[name]} Q`, 20, 60);
    });
    doc.setPage(1); // back to an earlier page
    doc.setFont(names[1], "normal");
    drawShapedText(doc, SAMPLES[names[1]], 20, 120);
    const file = save(doc);

    const pages = (await python("spans", file)).map((rows) => rows.map((row) => row.text).join(""));
    assert.equal(pages.length, names.length);
    names.forEach((name, i) => assert.ok(pages[i].includes(SAMPLES[name]), `page ${i + 1}`));
    assert.ok(pages[0].includes(SAMPLES[names[1]]));

    const fonts = await python("fonts", file);
    assert.deepEqual(Object.keys(fonts).sort(), [...names, "NotoSans"].sort());
    for (const [name, glyphs] of Object.entries(fonts)) {
      console.log(`  ${name}: ${glyphs.length} glyph outlines embedded`);
      assert.ok(glyphs.length > 1 && glyphs.length < 90, `${name}: ${glyphs.length}`);
    }
    assert.equal(fonts.NotoSans.length, 3); // .notdef, Q, and the cluster glyph for Q
  });

  test("the same cluster is embedded once", async () => {
    const count = async (times) => {
      const doc = makeDoc(["NotoSansTelugu"]);
      for (let i = 0; i < times; i++) drawShapedText(doc, SAMPLES.NotoSansTelugu, 20, 40 + 30 * i);
      return (await python("fonts", save(doc))).NotoSansTelugu.length;
    };
    assert.equal(await count(1), await count(8));
  });
});
