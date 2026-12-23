// Text extraction, one test per reader.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { drawShapedText, setShapedFallbacks } from "../src/index.js";
import { mupdf, pdfium, pdfjs, pdftotext } from "./extractors.mjs";
import { SAMPLES, makeDoc, save, squash } from "./helpers.mjs";

const LINES = [
  ...Object.entries(SAMPLES),
  ["NotoSansTelugu", "పేరు: Name (Form A) రాష్ట్ర ప్రభుత్వం 45%, ₹1,500"],
  ["NotoSansTelugu", "ముఖ్యమంత్రి కార్యాలయం — సంక్షేమ పథకాలు"],
  ["NotoSansDevanagari", "PDF में हिन्दी text मिलाकर, क्‍ष और ₹५००।"],
  ["NotoSansGujarati", "રાષ્ટ્રીય સંસ્કૃતિ કૃષ્ણ શિક્ષણ"],
];

function build(options) {
  const doc = makeDoc([...new Set(LINES.map(([name]) => name)), "NotoSans"], options);
  setShapedFallbacks(doc, ["NotoSans"]);
  doc.setFontSize(16);
  LINES.forEach(([name, text], i) => {
    doc.setFont(name, "normal");
    drawShapedText(doc, text, 20, 40 + 36 * i);
  });
  return doc;
}

const password = "test-only";
const files = {
  plain: [save(build(), "plain")],
  compressed: [save(build({ compress: true }), "compressed")],
  encrypted: [
    save(build({ compress: true, encryption: { userPassword: password, ownerPassword: "owner", userPermissions: ["print", "copy"] } }), "encrypted"),
    password,
  ],
};
const readers = {
  MuPDF: mupdf,
  PDFium: pdfium,
  "pdf.js": pdfjs,
  async pdftotext(...args) {
    const { text, errors } = await pdftotext(...args);
    assert.equal(errors, "", "pdftotext wrote warnings");
    return text;
  },
};

describe("extraction", { concurrency: 4 }, () => {
  for (const [reader, read] of Object.entries(readers)) {
    for (const [kind, args] of Object.entries(files)) {
      test(`${reader} returns the original text from a ${kind} file`, async () => {
        const text = squash(await read(...args));
        for (const [name, line] of LINES) assert.ok(text.includes(line), `${name}: ${line}\n got: ${text}`);
      });
    }
  }
});

test("doc.text still works with a shaped font, and output can be called twice", async () => {
  const doc = makeDoc(["NotoSans"]);
  doc.text("Plain jsPDF text", 20, 40);
  drawShapedText(doc, "shaped text", 20, 80);
  save(doc);
  drawShapedText(doc, "added later", 20, 120);
  doc.text("Also later", 20, 160);
  const text = squash(await pdfjs(save(doc)));
  assert.equal(text, "Plain jsPDF text shaped text added later Also later");
});
