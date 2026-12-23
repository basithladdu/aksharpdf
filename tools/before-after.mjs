// Writes docs/before-after.png: the same lines with plain jsPDF and with aksharpdf.
// Needs pdftoppm (Poppler) for the picture.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { drawShapedText } from "../src/index.js";
import { SAMPLES, makeDoc, root, save } from "../test/helpers.mjs";

const names = Object.keys(SAMPLES);
const doc = makeDoc(names, { format: [890, 290] });
const label = (text, x, y) => doc.setFont("helvetica", "bold").setFontSize(12).text(text, x, y);
label("Before: jsPDF doc.text", 20, 26);
label("After: aksharpdf", 480, 26);
names.forEach((name, i) => {
  const text = SAMPLES[name].split(" ").slice(0, 3).join(" ");
  doc.setFont(name, "normal").setFontSize(22);
  doc.text(text, 20, 66 + 40 * i);
  drawShapedText(doc, text, 480, 66 + 40 * i);
});
const out = path.join(root, "docs", "before-after");
fs.mkdirSync(path.dirname(out), { recursive: true });
const result = spawnSync("pdftoppm", ["-r", "120", "-png", "-singlefile", save(doc), out], { encoding: "utf8" });
if (result.status !== 0) throw new Error(result.stderr || result.error?.message);
