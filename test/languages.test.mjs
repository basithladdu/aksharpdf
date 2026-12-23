// More languages: drawing against MuPDF's own layout, and text from each reader.
// test/langs.json holds real text: CLDR language names, the Universal Declaration of Human Rights
// (Unicode's UDHR project) and, for Meetei Mayek, Wikidata labels. No native speaker has checked it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { drawShapedText } from "../src/index.js";
import { pdfjs, pdftotext } from "./extractors.mjs";
import { fontFile, makeDoc, root, run, save, squash, tmp } from "./helpers.mjs";

const all = JSON.parse(fs.readFileSync(path.join(root, "test", "langs.json"), "utf8"));
let count = 0;
const batch = async (command, jobs) => {
  const script = path.join(root, "test", "langs.py");
  const list = path.join(tmp, `languages-${count++}.json`);
  fs.writeFileSync(list, JSON.stringify(jobs));
  const { status, stdout, stderr } = await run("python", ["-W", "ignore", script, command, list]);
  if (status !== 0) throw new Error(stderr);
  return JSON.parse(stdout);
};
// Plain jsPDF draws these correctly, apart from kerning and small shifts of marks.
const PLAIN_IS_FINE = new Set("sat blt tl-Tglg am ti hy ka chr zgh vai ii iu".split(" "));
// MuPDF's HTML engine drops the kerning at each tsheg; Chrome's layout matches ours.
const LOOSE = { bo: 0.3, dz: 0.2 };
// Known reader failures, so that a change shows up. Drawing is not affected.
const UNREADABLE = {
  "pdf.js": new Set(["mn-Mong"]), // drops U+180E
  pdftotext: new Set(["ccp", "sa-Gran"]), // Xpdf 4.00 has no output for characters above U+FFFF
};

const lines = all.filter((lang) => !lang.rtl).flatMap(({ lines: texts, ...lang }) => texts.map((text) => ({ ...lang, text })));
const draw = (line, plain) => {
  const doc = makeDoc([line.font], { format: [1600, 200] });
  doc.setFontSize(20);
  if (plain) doc.text(line.text, 20, 100);
  else drawShapedText(doc, line.text, 20, 100);
  return save(doc);
};
const files = lines.map((line) => [draw(line), draw(line, true)]);

test("left-to-right languages: drawing matches the reference; plain doc.text does not", async () => {
  const rows = await batch("compare", lines.map((line, i) => ({ ...line, font: fontFile(line.font), size: 20, files: files[i] })));
  const worst = {};
  rows.forEach(([shaped, plain], i) => {
    const { id, text } = lines[i];
    assert.ok(shaped < (LOOSE[id] ?? 0.01), `${id}: shaped mismatch ${shaped}: ${text}`);
    worst[id] = Math.max(worst[id] ?? 0, plain);
  });
  for (const [id, plain] of Object.entries(worst)) {
    if (!PLAIN_IS_FINE.has(id)) assert.ok(plain > 0.07, `${id}: plain mismatch ${plain}`);
  }
});

const readers = {
  MuPDF: async () => batch("text", files.map(([file]) => file)),
  pdftotext: async () => Promise.all(files.map(async ([file]) => (await pdftotext(file)).text)),
  "pdf.js": async () => {
    const out = [];
    for (const [file] of files) out.push(await pdfjs(file));
    return out;
  },
};
for (const [reader, read] of Object.entries(readers)) {
  test(`left-to-right languages: ${reader} returns the exact text`, async () => {
    (await read()).forEach((text, i) => {
      const { id, text: want } = lines[i];
      if (UNREADABLE[reader]?.has(id)) assert.notEqual(squash(text), squash(want), `${id} now works; update the list`);
      else assert.equal(squash(text), squash(want), id);
    });
  });
}
