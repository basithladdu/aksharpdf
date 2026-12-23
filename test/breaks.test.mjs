import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { getShapedTextWidth, splitShapedText } from "../src/index.js";
import { breakable } from "../src/breaks.js";
import { makeDoc, root } from "./helpers.mjs";

const langs = JSON.parse(fs.readFileSync(path.join(root, "test", "langs.json"), "utf8"));
const parts = (text) => [...breakable(text)].map(([match]) => match);

for (const id of ["th", "lo", "km", "my", "bo", "dz", "am"]) {
  test(`${id}: long text without spaces wraps, fits, and loses nothing`, () => {
    const { font, lines } = langs.find((lang) => lang.id === id);
    const text = lines.at(-1).replace(/ /g, "");
    const doc = makeDoc([font]);
    doc.setFontSize(20);
    const out = splitShapedText(doc, text, 150);
    assert.ok(out.length > 2, `${out.length} lines`);
    assert.equal(out.join(""), text);
    for (const line of out) assert.ok(getShapedTextWidth(doc, line) <= 150.001, line);
  });
}

test("no break inside a stack or before a final consonant or a sign", () => {
  assert.ok(!parts("កំសាន្ដ រួម").some((part) => /\u17D2$/.test(part)));
  assert.ok(!parts("ကမ္ဘာ့ကုလသမဂ္ဂ").some((part) => /\u1039$/.test(part)));
  assert.ok(!parts("ต่าง ๆ และอื่นๆ").some((part) => /^ๆ/.test(part)));
  assert.ok(!parts("ຈື່ງຕ້ອງ").includes("ງ"));
});

test("Shan stays whole between spaces, and other scripts are untouched", () => {
  const shan = langs.find((lang) => lang.id === "shn").lines[0];
  assert.equal(parts(shan).length, shan.split(" ").length);
  assert.deepEqual(parts("విద్యార్థి ab-cd  हिन्दी"), ["విద్యార్థి", " ab-cd", "  हिन्दी"]);
  assert.deepEqual(parts("ab\u200Bcd"), ["ab\u200B", "cd"]);
});
