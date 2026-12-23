// jspdf-autotable with enableShapedText.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import autoTable from "jspdf-autotable";
import { jsPDF } from "jspdf";
import { drawShapedText, enableShapedText, getShapedTextWidth, setShapedFallbacks, splitShapedText } from "../src/index.js";
import { mupdf, pdfium, pdfjs, pdftotext } from "./extractors.mjs";
import { SAMPLES, fontBytes, fontFile, makeDoc, python, save, squash, tmp } from "./helpers.mjs";

const SIZE = 11;
const PAD = 5;
const LONG = {
  NotoSansTelugu: "శ్రీకాకుళం జిల్లా విద్యార్థుల దరఖాస్తు పత్రాలను క్షేత్ర స్థాయిలో పరిశీలించి Form 12A ప్రకారం నమోదు చేస్తారు",
  NotoSansDevanagari: "राष्ट्रीय छात्रवृत्ति के लिए विद्यार्थी का आवेदन पत्र Form 12A के अनुसार क्षेत्रीय कार्यालय में जमा होगा",
};
const SHORT = { NotoSansTelugu: "స్త్రీ శిక్షణ", NotoSansDevanagari: "स्त्री शिक्षा" };

/** A table over several pages. Returns the document and every line that autotable drew. */
export function table(shaped) {
  const doc = makeDoc(["NotoSansTelugu", "NotoSansDevanagari", "NotoSans"], { orientation: "portrait", format: [595, 420] });
  setShapedFallbacks(doc, ["NotoSans"]);
  doc.setLineHeightFactor(1.6);
  if (shaped) enableShapedText(doc);
  const drawn = [];
  const rows = Array.from({ length: 24 }, (_, i) => {
    const font = i % 2 ? "NotoSansDevanagari" : "NotoSansTelugu";
    const cell = (content, styles) => ({ content, styles: { font, ...styles } });
    return [String(i + 1), cell(i % 3 ? SHORT[font] : LONG[font]), cell(SAMPLES[font].split(" ")[2]), cell(`₹${(i + 1) * 1250}.00`)];
  });
  rows.splice(5, 0, [{ content: "ఉప మొత్తం: ప్రశ్నపత్రం ముద్రణ (Printing)", colSpan: 3 }, "₹18,750.00"]);
  autoTable(doc, {
    theme: "plain",
    margin: 30,
    styles: { font: "NotoSansTelugu", fontStyle: "normal", fontSize: SIZE, cellPadding: PAD, textColor: 0 },
    headStyles: { fontStyle: "normal" },
    footStyles: { fontStyle: "normal" },
    columnStyles: { 1: { cellWidth: 150 }, 3: { halign: "right" } },
    head: [["క్రమ", "వివరాలు", "ప్రశ్నపత్రం", { content: "మొత్తం ₹", styles: { halign: "right" } }]],
    body: rows,
    foot: [[{ content: "మొత్తం కార్యక్రమం", colSpan: 3 }, { content: "₹1,31,250.00", styles: { halign: "right" } }]],
    didDrawCell({ cell, section, column }) {
      const page = doc.getCurrentPageInfo().pageNumber;
      const pitch = SIZE * 1.6;
      cell.text.forEach((text, i) => {
        const baseline = cell.y + PAD + SIZE * 0.85 + i * pitch;
        drawn.push({ page, text, section, column: column.index, size: SIZE, cell: { x: cell.x, y: cell.y, width: cell.width, height: cell.height },
          fonts: [cell.styles.font, "NotoSans"].map(fontFile), box: [cell.x - 2, baseline - 1.05 * SIZE, cell.x + cell.width + 2, baseline + 0.5 * SIZE] });
      });
    },
  });
  return { doc, drawn };
}

async function mismatches({ doc, drawn }, name) {
  const listing = path.join(tmp, `${name}.json`);
  fs.writeFileSync(listing, JSON.stringify(drawn));
  return python("lines", save(doc, name), listing);
}

const good = table(true);
const file = save(good.doc, "table");
if (process.env.KEEP) fs.copyFileSync(file, process.env.KEEP);

describe("jspdf-autotable", { concurrency: 4 }, () => {
  test("every line of a multi-page table matches MuPDF's layout", async () => {
    const result = await mismatches(good, "table-lines");
    const worst = Math.max(...result);
    console.log(`  ${result.length} lines on ${good.doc.getNumberOfPages()} pages, worst mismatch ${(100 * worst).toFixed(2)}%`);
    result.forEach((value, i) => assert.ok(value < 0.01, `${good.drawn[i].text}: ${value}`));
  });

  test("without enableShapedText the same table is wrong", async () => {
    const plain = table(false);
    plain.drawn = plain.drawn.filter(({ text }) => /[\u0900-\u0dff]/.test(text) && !/[a-z]/i.test(text));
    const result = await mismatches(plain, "table-plain");
    const wrong = result.filter((value) => value > 0.1).length;
    console.log(`  plain jsPDF: ${wrong} of ${result.length} Indic lines wrong`);
    assert.ok(wrong > 0.8 * result.length);
  });

  test("wrapping, column widths, row heights and page breaks fit the shaped text", () => {
    const { doc, drawn } = good;
    assert.ok(doc.getNumberOfPages() >= 3);
    for (const section of ["head", "foot"]) {
      assert.equal(new Set(drawn.filter((d) => d.section === section).map((d) => d.page)).size, doc.getNumberOfPages());
    }
    doc.setFontSize(SIZE);
    const cells = new Map();
    for (const line of drawn) {
      doc.setFont(path.basename(line.fonts[0]).replace("-Regular.ttf", ""), "normal");
      assert.ok(getShapedTextWidth(doc, line.text) <= line.cell.width - 2 * PAD + 1.01, line.text);
      assert.ok(line.cell.y + line.cell.height <= 595 - 30 + 0.01);
      const key = [line.page, line.cell.x, line.cell.y].join();
      cells.set(key, [...(cells.get(key) ?? []), line]);
    }
    const wrapped = [...cells.values()].filter((lines) => lines.length > 2);
    assert.ok(wrapped.length >= 4);
    for (const lines of wrapped) {
      assert.ok(lines[0].cell.height >= lines.length * SIZE * 1.6 + 2 * PAD - 0.01);
      assert.ok(Object.values(LONG).includes(lines.map((line) => line.text).join(" ")));
    }
  });

  test("rupee amounts are right-aligned", async () => {
    const amounts = good.drawn.filter(({ text }) => /^₹\d/.test(text));
    assert.ok(amounts.length >= 15);
    const pages = await python("spans", file);
    for (const { page, text, cell } of amounts) {
      const middle = cell.y + cell.height / 2;
      const spans = pages[page - 1].filter(({ bbox }) => bbox[0] > cell.x - 1 && bbox[1] < middle && bbox[3] > cell.y && bbox[1] > cell.y - 8);
      const right = Math.max(...spans.map(({ bbox }) => bbox[2]));
      assert.ok(Math.abs(right - (cell.x + cell.width - PAD)) < 0.6, `${text}: ${right}`);
    }
  });

  const readers = { MuPDF: mupdf, PDFium: pdfium, "pdf.js": pdfjs, pdftotext: async (f) => (await pdftotext(f)).text };
  for (const [reader, read] of Object.entries(readers)) {
    test(`${reader} returns every line of the table`, async () => {
      const text = squash(await read(file));
      for (const line of good.drawn) assert.ok(text.includes(line.text), `${line.text}\n got: ${text}`);
    });
  }
});

describe("enableShapedText", () => {
  const fixed = (doc) => {
    doc.setCreationDate("D:20260101000000+00'00'");
    doc.setFileId("0123456789ABCDEF0123456789ABCDEF");
    return doc;
  };
  const fill = (doc) => {
    doc.addFileToVFS("plain.ttf", fontBytes("NotoSansTelugu").toString("base64"));
    doc.addFont("plain.ttf", "PlainTelugu", "normal");
    for (const font of ["helvetica", "PlainTelugu"]) {
      doc.setFont(font, "normal").setFontSize(12);
      doc.text("one two three four five six", 20, 20, { maxWidth: 40, align: "justify" });
      doc.text(["తెలుగు", "two"], 60, 60, { align: "right", angle: 20, charSpace: 1 }).text("old order", 9, 9, null, 30, "center");
      doc.text("", 1, 1);
      doc.text(`${doc.getTextWidth("wide")} ${doc.getStringUnitWidth("ab", { fontSize: 9 })}`, 20, 90);
      doc.text(doc.splitTextToSize("averyveryverylongword and more", 20, { textIndent: 2 }), 20, 100);
      doc.text(JSON.stringify(doc.getTextDimensions("some text", { maxWidth: 10 })), 20, 130);
      autoTable(doc, { startY: 140, styles: { font }, head: [["a", "b"]], body: [["long text ".repeat(20), "₹5"]], foot: [["c", "d"]] });
      doc.addPage();
    }
    return doc.output();
  };

  test("leaves other fonts byte for byte as they were", () => {
    const untouched = fill(fixed(new jsPDF()));
    assert.ok(untouched.length > 20000);
    assert.equal(fill(enableShapedText(fixed(new jsPDF()))), untouched);
    // The same again in a document that also holds a shaped font.
    const withFont = () => fixed(makeDoc(["NotoSansTelugu"], { unit: "mm", format: "a4" }));
    assert.equal(fill(enableShapedText(withFont())), fill(withFont()));
  });

  test("changes one document only, and calling it twice is harmless", () => {
    const [one, two] = [makeDoc(["NotoSansTelugu"]), makeDoc(["NotoSansTelugu"])];
    const text = SAMPLES.NotoSansTelugu;
    const before = two.getTextWidth(text);
    enableShapedText(enableShapedText(one));
    assert.ok(Math.abs(one.getTextWidth(text) - getShapedTextWidth(one, text)) < 1e-9);
    assert.equal(two.getTextWidth(text), before);
    assert.notEqual(one.getTextWidth(text), before);
  });

  test("doc.text writes what drawShapedText writes", () => {
    const pages = [(doc, ...args) => doc.text(...args), drawShapedText].map((draw) => {
      const doc = enableShapedText(makeDoc(["NotoSansTelugu"]));
      draw(doc, SAMPLES.NotoSansTelugu, 200, 50, { maxWidth: 150, align: "center", angle: 10 });
      return doc.internal.pages[1].join("\n");
    });
    assert.equal(pages[0], pages[1]);
    const doc = enableShapedText(makeDoc(["NotoSansTelugu"]));
    assert.equal(doc.text("", 1, 1), doc);
    assert.equal(doc.text([], 1, 1), doc);
    assert.throws(() => doc.text("ఆ", 1, 1, { align: "justify" }), /unsupported align/);
    assert.throws(() => doc.text("ఆ", 1, 1, { isInputRtl: true }), /isInputRtl/);
    assert.throws(() => doc.text("ఆ", 1, 1, null, 45), /options object/);
    assert.throws(() => doc.text(1, 1, "ఆ"), /argument order/);
    assert.throws(() => doc.text("اردو", 1, 1), /no registered font covers/);
  });

  test("splitTextToSize breaks a too-long word, but never inside a conjunct", () => {
    const doc = enableShapedText(makeDoc([...Object.keys(SAMPLES), "NotoSans"]));
    doc.setFontSize(16);
    for (const [name, text] of [...Object.entries(SAMPLES), ["NotoSans", "averyveryverylongword@example.test"]]) {
      doc.setFont(name, "normal");
      const word = text.replaceAll(" ", "");
      const pieces = doc.splitTextToSize(word, 60);
      assert.ok(pieces.length > 1, name);
      assert.equal(pieces.join(""), word);
      const sum = pieces.reduce((total, piece) => total + getShapedTextWidth(doc, piece), 0);
      assert.ok(Math.abs(sum - getShapedTextWidth(doc, word)) < 1e-6, `${name}: a break changed the shapes`);
      for (const piece of pieces) assert.doesNotMatch(piece, /^\p{M}|[\u094d\u09cd\u0c4d\u0ccd]$/u, `${name}: ${pieces}`);
      assert.deepEqual(splitShapedText(doc, word, 60), [word]);
    }
  });
});
