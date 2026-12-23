import { test } from "node:test";
import assert from "node:assert/strict";
import * as hb from "harfbuzzjs";
import { jsPDF } from "jspdf";
import * as api from "../src/index.js";
import { SAMPLES, fontBytes, makeDoc } from "./helpers.mjs";

const { addShapedFont, drawShapedText, getShapedTextWidth, setShapedFallbacks, splitShapedText } = api;
const pageOps = (doc) => doc.internal.pages[doc.getCurrentPageInfo().pageNumber].join("\n");
const TELUGU = "ఆంధ్రప్రదేశ్ రాష్ట్ర ప్రభుత్వం విద్యార్థుల దరఖాస్తు పత్రాలను స్వీకరిస్తుంది మరియు క్షేత్ర స్థాయిలో పరిశీలిస్తుంది";

for (const [name, text] of Object.entries(SAMPLES)) {
  test(`${name}: width equals HarfBuzz's own advances, not jsPDF's`, () => {
    const font = new hb.Font(new hb.Face(new hb.Blob(new Uint8Array(fontBytes(name)))));
    const buffer = new hb.Buffer();
    buffer.addText(text);
    buffer.guessSegmentProperties();
    hb.shape(font, buffer);
    const units = buffer.getGlyphPositions().reduce((sum, p) => sum + p.xAdvance, 0);
    const doc = makeDoc([name]);
    doc.setFontSize(20);
    assert.ok(Math.abs(getShapedTextWidth(doc, text) - units / 50) < 1e-6);
    assert.ok(Math.abs(doc.getTextWidth(text) - units / 50) > 1);
  });
}

test("wrapping breaks only at spaces and fits", () => {
  const doc = makeDoc(["NotoSansTelugu"], { unit: "mm" });
  doc.setFontSize(14);
  const lines = splitShapedText(doc, TELUGU, 60);
  assert.ok(lines.length > 2);
  assert.equal(lines.join(" "), TELUGU);
  for (const line of lines) assert.ok(getShapedTextWidth(doc, line) <= 60);
  // Greedy: the next word would not have fitted.
  for (let i = 0; i + 1 < lines.length; i++) {
    assert.ok(getShapedTextWidth(doc, `${lines[i]} ${lines[i + 1].split(" ")[0]}`) > 60);
  }
});

test("a word wider than maxWidth stays whole; newlines and no-break spaces are kept", () => {
  const doc = makeDoc(["NotoSansTelugu"]);
  assert.deepEqual(splitShapedText(doc, "ఆ స్వాతంత్ర్యం ఆ", 20), ["ఆ", "స్వాతంత్ర్యం", "ఆ"]);
  assert.deepEqual(splitShapedText(doc, "ఆ\n\nఆ", 200), ["ఆ", "", "ఆ"]);
  assert.deepEqual(splitShapedText(doc, "ఆ\u00a0ఆ", 1), ["ఆ\u00a0ఆ"]);
});

test("character spacing with right-to-left text throws and leaves the page unchanged", () => {
  const doc = makeDoc(["NotoSansHebrew"]);
  doc.setCharSpace(1);
  const before = pageOps(doc);
  assert.throws(() => drawShapedText(doc, "עברית", 10, 10), /character spacing/);
  assert.equal(pageOps(doc), before);
});

test("characters without a glyph throw; a fallback font fixes it", () => {
  const doc = makeDoc(["NotoSansTelugu", "NotoSans"]);
  const before = pageOps(doc);
  assert.throws(() => drawShapedText(doc, "తెలుగు A", 10, 10), /U\+0041/);
  assert.equal(pageOps(doc), before);
  setShapedFallbacks(doc, ["NotoSans"]);
  drawShapedText(doc, "తెలుగు A", 10, 10);
  assert.throws(() => setShapedFallbacks(doc, ["Nope"]), /not registered/);
});

test("bad input throws a clear error", () => {
  const doc = makeDoc(["NotoSansTelugu"]);
  assert.throws(() => drawShapedText(doc, "ఆ", 1, 1, { baseline: "top" }), /unsupported option: baseline/);
  assert.throws(() => drawShapedText(doc, "ఆ", 1, 1, { align: "justify" }), /unsupported align/);
  assert.throws(() => drawShapedText(doc, "ఆ", 1, 1, { angle: "9" }), /angle/);
  assert.throws(() => drawShapedText(doc, "ఆ", NaN, 1), /x and y/);
  assert.throws(() => drawShapedText(doc, 5, 1, 1), /must be a string/);
  assert.throws(() => splitShapedText(doc, "ఆ", 0), /maxWidth/);
  assert.throws(() => addShapedFont(doc, "X", "normal", Buffer.from("wOF2aaaaaaaaaaaa")), /not a TrueType/);
  assert.throws(() => addShapedFont(doc, "NotoSansTelugu", "normal", fontBytes("NotoSansTelugu")), /already/);
  doc.setFont("helvetica", "normal");
  assert.throws(() => drawShapedText(doc, "ఆ", 1, 1), /was not registered/);
  assert.throws(() => drawShapedText(new jsPDF(), "ఆ", 1, 1), /addShapedFont first/);
});

test("the jsPDF font, size and colour are the same after drawing with a fallback", () => {
  const doc = makeDoc(["NotoSansTelugu", "NotoSans"]);
  setShapedFallbacks(doc, ["NotoSans"]);
  doc.setFontSize(17).setTextColor(10, 20, 30);
  const color = doc.getTextColor(); // jsPDF rounds the values it was given
  drawShapedText(doc, "తెలుగు ABC", 10, 30);
  assert.equal(doc.getFont().fontName, "NotoSansTelugu");
  assert.equal(doc.getFontSize(), 17);
  assert.equal(doc.getTextColor(), color);
});

test("install adds methods to jsPDF documents", () => {
  const saved = { ...jsPDF.API };
  api.install(jsPDF);
  const doc = new jsPDF();
  doc.addShapedFont("T", "normal", fontBytes("NotoSansTelugu")).setFont("T", "normal");
  assert.equal(doc.shapedText("తెలుగు", 10, 10), doc);
  assert.ok(doc.getShapedTextWidth("తెలుగు") > 0);
  assert.deepEqual(doc.splitShapedText("ఆ ఆ", 100), ["ఆ ఆ"]);
  for (const key of Object.keys(jsPDF.API)) if (!(key in saved)) delete jsPDF.API[key];
});
