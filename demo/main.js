import { jsPDF } from "jspdf";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { addShapedFont, drawShapedText, setShapedFallbacks, splitShapedText } from "../src/index.js";

pdfjs.GlobalWorkerOptions.workerSrc = "pdf.worker.mjs";
const $ = (id) => document.getElementById(id);
const LANGS = __LANGS__;
const W = 420, H = 200;
const fonts = new Map();
const saved = {};
let lang = LANGS[0];
let run = 0;

async function font(name) {
  if (!fonts.has(name)) {
    const load = (async () => {
      const response = await fetch(`fonts/${name}-Regular.ttf`);
      if (!response.ok) throw new Error(`The ${name} font did not load.`);
      const bytes = await response.arrayBuffer();
      document.fonts.add(await new FontFace(name, bytes.slice(0)).load());
      return bytes;
    })();
    load.catch(() => fonts.delete(name));
    fonts.set(name, load);
  }
  return fonts.get(name);
}

const base64 = (buffer) => {
  let out = "";
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 32768) out += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(out);
};
const page = () => new jsPDF({ unit: "pt", orientation: "landscape", format: [W, H] }).setLineHeightFactor(1.75);

const options = (l) => ({ align: l.rtl ? "right" : "left" });
/** Draw the lines at a size where they fit the page. Returns the size that was used. */
function fill(doc, size, l, split, draw) {
  for (;; size -= 3) {
    doc.setFontSize(size);
    const lines = split(W - 48);
    if (size <= 14 || size * 1.5 + (lines.length - 1) * size * 1.75 < H - 24) {
      draw(lines, l.rtl ? W - 24 : 24, 14 + size * 1.25);
      return size;
    }
  }
}

function plain(text, bytes, l, size) {
  const doc = page();
  doc.addFileToVFS("f.ttf", base64(bytes));
  doc.addFont("f.ttf", "F", "normal");
  doc.setFont("F", "normal");
  fill(doc, size, l, (w) => doc.splitTextToSize(text, w), (lines, x, y) => doc.text(lines, x, y, options(l)));
  return doc.output("arraybuffer");
}

function shaped(text, bytes, latin, l) {
  const doc = page();
  addShapedFont(doc, "F", "normal", bytes);
  if (latin) {
    addShapedFont(doc, "L", "normal", latin);
    setShapedFallbacks(doc, ["L"]);
  }
  doc.setFont("F", "normal");
  const size = fill(doc, 41, l, (w) => splitShapedText(doc, text, w),
    (lines, x, y) => drawShapedText(doc, lines.join("\n"), x, y, options(l)));
  return { data: doc.output("arraybuffer"), size };
}

async function show(id, data, mine) {
  saved[id] = data.slice(0);
  const task = pdfjs.getDocument({ data: new Uint8Array(data) });
  const pdf = await task.promise;
  const sheet = await pdf.getPage(1);
  const target = $(id);
  const viewport = sheet.getViewport({ scale: (target.clientWidth * Math.min(devicePixelRatio, 3)) / W });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await sheet.render({ canvas, canvasContext: canvas.getContext("2d"), viewport, background: "#fffdf8" }).promise;
  const { items } = await sheet.getTextContent();
  if (mine === run) {
    target.width = canvas.width;
    target.height = canvas.height;
    target.getContext("2d").drawImage(canvas, 0, 0);
    $(`${id}Text`).textContent = items.map((item) => item.str + (item.hasEOL ? " " : "")).join("").trim() || "Nothing";
  }
  await task.destroy();
}

async function draw() {
  const mine = ++run;
  const text = $("text").value.trim().slice(0, 160) || " ";
  try {
    const bytes = await font(lang.font);
    let ours;
    try {
      ours = shaped(text, bytes, null, lang);
    } catch {
      ours = shaped(text, bytes, await font("NotoSans"), lang);
    }
    if (mine !== run) return;
    const before = plain(text, bytes, lang, ours.size);
    await Promise.all([show("plain", before, mine), show("ours", ours.data, mine)]);
    if (mine === run) $("msg").textContent = "";
  } catch (error) {
    if (mine === run) $("msg").textContent = /glyph|font/i.test(error.message)
      ? "This font does not have one of those letters. Pick the matching language above."
      : `That did not work: ${error.message}`;
  }
}

function pick(next, keepText) {
  lang = next;
  for (const button of $("chips").children) button.setAttribute("aria-pressed", button.dataset.id === lang.id);
  $("text").style.fontFamily = `"${lang.font}", "Baloo 2", sans-serif`;
  $("text").lang = lang.id;
  if (!keepText) $("text").value = lang.text;
  $("msg").textContent = "Making the PDFs…";
  draw();
}

$("chips").append(...LANGS.map((l) => {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.id = l.id;
  button.textContent = l.name;
  button.onclick = () => pick(l);
  return button;
}));

let timer;
$("text").oninput = () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    // Typing in another script switches to its font.
    const value = $("text").value;
    const count = (l) => (value.match(new RegExp(`\\p{Script=${l.script}}`, "gu")) ?? []).length;
    const best = LANGS.reduce((a, b) => (count(b) > count(a) ? b : a), lang);
    if (best !== lang) pick(best, true);
    else draw();
  }, 180);
};
for (const id of ["plain", "ours"]) {
  $(`${id}Save`).onclick = () => {
    if (!saved[id]) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([saved[id]], { type: "application/pdf" }));
    link.download = id === "ours" ? "with-aksharpdf.pdf" : "plain-jspdf.pdf";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  };
}
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("code").textContent);
    $("copy").textContent = "Copied";
  } catch {
    getSelection().selectAllChildren($("code"));
    $("copy").textContent = "Press Ctrl+C";
  }
};
pick(LANGS[0]);
