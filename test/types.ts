// Compiled by types.test.mjs, never run.
import { jsPDF } from "jspdf";
import {
  addShapedFont,
  drawShapedText,
  enableShapedText,
  getShapedTextWidth,
  install,
  setShapedFallbacks,
  splitShapedText,
  type ShapedTextOptions,
} from "aksharpdf";

const Patched: typeof jsPDF = install(jsPDF);
const doc = new Patched();
const options: ShapedTextOptions = { maxWidth: 100, align: "right", angle: 90 };
const chained: jsPDF = addShapedFont(doc, "T", "normal", new ArrayBuffer(8));
addShapedFont(doc, "U", "normal", new Uint8Array(8));
enableShapedText(setShapedFallbacks(chained, ["U"]));
drawShapedText(doc, "text", 1, 2, options).text("more", 1, 2);
const width: number = getShapedTextWidth(doc, "text") + doc.getShapedTextWidth("text");
const lines: string[] = [...splitShapedText(doc, "text", width), ...doc.splitShapedText("text", 5)];
doc.addShapedFont("V", "normal", new Uint8Array(8)).setShapedFallbacks(["V"]).enableShapedText();
doc.shapedText(lines.join("\n"), 1, 2, { align: "center" });

// @ts-expect-error justify is not supported
drawShapedText(doc, "text", 1, 2, { align: "justify" });
// @ts-expect-error font data must be bytes
addShapedFont(doc, "T", "normal", "base64");
// @ts-expect-error x and y are required
doc.shapedText("text");
