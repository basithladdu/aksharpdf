import fs from "node:fs";
import path from "node:path";
import { getDocument, VerbosityLevel } from "pdfjs-dist/legacy/build/pdf.mjs";
import { python, root, run } from "./helpers.mjs";

/** pdftotext. Returns the text and anything written to stderr. */
export async function pdftotext(file, password) {
  const auth = password ? ["-upw", password] : [];
  const { stdout, stderr } = await run(process.env.PDFTOTEXT || "pdftotext", [...auth, "-enc", "UTF-8", file, "-"]);
  return { text: stdout, errors: stderr };
}

export async function pdfjs(file, password) {
  const task = getDocument({
    data: new Uint8Array(fs.readFileSync(file)),
    password,
    verbosity: VerbosityLevel.ERRORS,
    standardFontDataUrl: path.join(root, "node_modules/pdfjs-dist/standard_fonts/").replaceAll("\\", "/"),
  });
  const pdf = await task.promise;
  let text = "";
  for (let n = 1; n <= pdf.numPages; n++) {
    const { items } = await (await pdf.getPage(n)).getTextContent();
    text += items.map((item) => item.str + (item.hasEOL ? "\n" : "")).join("") + "\n";
  }
  await task.destroy();
  return text;
}

export const mupdf = (file, password = "") => python("text", "mupdf", file, password);
export const pdfium = (file, password = "") => python("text", "pdfium", file, password);
