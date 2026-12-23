// Right to left: bidi order, drawing against MuPDF and Chrome, and text from each reader.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { asSeen, bidiRuns } from "../src/bidi.js";
import { drawShapedText, getShapedTextWidth, setShapedFallbacks, splitShapedText } from "../src/index.js";
import { pdfjs, pdftotext } from "./extractors.mjs";
import { fontFile, makeDoc, root, run, save, squash, tmp } from "./helpers.mjs";

let count = 0;
const batch = async (command, jobs) => {
  const script = path.join(root, "test", "langs.py");
  const list = path.join(tmp, `rtl-${count++}.json`);
  fs.writeFileSync(list, JSON.stringify(jobs));
  const { status, stdout, stderr } = await run("python", ["-W", "ignore", script, command, list]);
  if (status !== 0) throw new Error(stderr);
  return JSON.parse(stdout);
};
const lines = JSON.parse(fs.readFileSync(path.join(root, "test", "langs.json"), "utf8"))
  .filter((lang) => lang.rtl)
  .flatMap(({ lines: texts, ...lang }) => texts.map((text) => ({ ...lang, text })));
// Words from CLDR with numbers, brackets and English. One font has every sign, so that both layouts
// take the same glyphs; Latin letters come from Noto Sans.
const MIXED = [
  "اردو 45 انگریزی 12.5 ہندی", "اردو (ہندی) 2026-12-23 [تمل]", "قیمت ۱۲۳ روپے، 45% (3/4)", "اردو English ہندی",
  "PDF اردو text ہندی 12", "Hindi اردو, 45 ہندی: Tamil.", "اردو A (B) ہندی!", "العربية ١٢٣ + 456 = ٥٧٩", "\u200FABC اردو",
].map((text) => ({ id: "mixed", font: "NotoSansArabic", rtl: true, text }));
MIXED.push(...["עברית 12.5 (אנגלית)", "עברית English הינדי 45%", "Hebrew עברית, 45 הינדי.", "עברית - 5 עד 10"]
  .map((text) => ({ id: "mixed", font: "NotoSansHebrew", rtl: true, text })));

const draw = ({ font, text }, how = (doc) => drawShapedText(doc, text, 20, 100)) => {
  const doc = makeDoc([...new Set([font, "NotoSans"])], { format: [1600, 200] });
  setShapedFallbacks(doc, ["NotoSans"]);
  doc.setFontSize(20);
  how(doc);
  return save(doc);
};
const files = [...lines, ...MIXED].map((line) => draw(line));

test("visual order matches the Unicode conformance cases", () => {
  const cases = fs.readFileSync(path.join(root, "test", "bidi-cases.txt"), "utf8").split("\n").filter((l) => /^[^#]/.test(l));
  assert.ok(cases.length > 500);
  for (const line of cases) {
    const [codes, direction, , levels, order] = line.split(";");
    const mark = ["\u200E", "\u200F", ""][direction]; // our way to set the paragraph direction
    const text = mark + codes.split(" ").map((c) => String.fromCodePoint(parseInt(c, 16))).join("");
    const removed = levels.split(" ").map((level) => level === "x");
    const seen = bidiRuns(text)
      .flatMap(({ text: part, start, rtl }) => {
        const at = [...part].map((_, i) => start + i - mark.length);
        return rtl ? at.reverse() : at;
      })
      .filter((i) => i >= 0 && !removed[i]);
    assert.equal(seen.join(" "), order.trim(), line);
  }
});

test("wrapped lines keep the order that they have in the whole paragraph", () => {
  const seen = (line) => bidiRuns(line).map((r) => (r.rtl ? asSeen(r.text) : r.text)).join("").replace(/\p{Cf}/gu, "");
  const doc = makeDoc(["NotoSansArabic", "NotoSans"]);
  setShapedFallbacks(doc, ["NotoSans"]);
  // The paragraph is right to left, so the full stop goes to the left of the English word.
  const out = splitShapedText(doc, "اردو Form.", getShapedTextWidth(doc, "Form.") * 1.1);
  assert.equal(out.length, 2);
  assert.equal(seen("Form."), "Form.");
  assert.equal(seen(out[1]), ".Form");
});

test("drawing matches MuPDF's layout", async () => {
  // MuPDF's HTML engine places Nastaliq differently from Chrome; see the next test.
  const some = lines.filter((line) => line.font !== "NotoNastaliqUrdu");
  const rows = await batch("compare", some.map((line) => ({
    ...line, font: fontFile(line.font), size: 20, files: [draw(line)],
  })));
  rows.forEach(([shaped], i) => assert.ok(shaped < 0.01, `${some[i].id}: ${shaped}`));
});

const chrome = [
  process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome",
  "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((file) => file && fs.existsSync(file));

test("drawing matches Chrome's layout, with Nastaliq, numbers and English", { skip: !chrome && "Chrome not found; set CHROME" }, async () => {
  const all = [...lines, ...MIXED];
  const faces = [...new Set([...all.map((l) => l.font), "NotoSans"])].map(
    (font) => `@font-face{font-family:"${font}";src:url("${pathToFileURL(fontFile(font))}")}`,
  );
  const html = `<!doctype html><meta charset=utf-8><style>@page{size:1600pt 200pt;margin:0}body{margin:0}${faces.join("")}
    p{margin:0;padding:50pt 20pt;height:99pt;overflow:hidden;font-size:20pt;white-space:pre;break-after:page;unicode-bidi:plaintext}</style>
    ${all.map((l) => `<p style='font-family:"${l.font}","NotoSans"'>${l.text}</p>`).join("")}`;
  const page = path.join(tmp, "rtl.html");
  const pdf = path.join(tmp, "rtl-chrome.pdf");
  fs.writeFileSync(page, html);
  await run(chrome, [
    "--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${path.join(tmp, "chrome-rtl")}`,
    "--allow-file-access-from-files", "--no-pdf-header-footer", "--virtual-time-budget=8000",
    `--print-to-pdf=${pdf}`, pathToFileURL(page).href,
  ]);
  const rows = await batch("pages", [{ pdf, files }]);
  assert.equal(rows.length, all.length);
  rows.forEach((wrong, i) => assert.ok(wrong < 0.01, `${all[i].id} ${all[i].text}: ${wrong}`));
});

// Readers put right-to-left lines in order by their own rules, which our file cannot control. The
// numbers are lines returned exactly, so that a change shows up.
const EXACT = { MuPDF: 22, pdftotext: 25, "pdf.js": 29 };
const readers = {
  MuPDF: async (list) => batch("text", list),
  pdftotext: async (list) => Promise.all(list.map(async (file) => (await pdftotext(file)).text.replace(/[\u202A-\u202E]/g, ""))),
  "pdf.js": async (list) => {
    const out = [];
    for (const file of list) out.push(await pdfjs(file));
    return out;
  },
};
for (const [reader, read] of Object.entries(readers)) {
  test(`${reader}: right-to-left text that comes back exactly`, async () => {
    const texts = await read(files.slice(0, lines.length));
    const failed = lines.filter((line, i) => squash(texts[i]) !== squash(line.text)).map((line) => line.id);
    console.log(`  ${reader}: ${lines.length - failed.length} of ${lines.length} lines; not exact: ${failed.join(" ")}`);
    assert.ok(lines.length - failed.length >= EXACT[reader]);
  });
}
