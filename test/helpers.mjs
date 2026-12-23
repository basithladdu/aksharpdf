import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { text as readText } from "node:stream/consumers";
import { jsPDF } from "jspdf";
import { addShapedFont } from "../src/index.js";

export const root = fileURLToPath(new URL("..", import.meta.url));
export const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aksharpdf-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }));

export const fontFile = (name) => path.join(root, "fonts", `${name}-Regular.ttf`);
export const fontBytes = (name) => fs.readFileSync(fontFile(name));

/** Conjuncts, reordered vowels and split vowels in six scripts. */
export const SAMPLES = {
  NotoSansTelugu: "శ్రీకాకుళం విద్యార్థి ప్రశ్నపత్రం క్షేత్రం స్త్రీ",
  NotoSansDevanagari: "हिन्दी विद्यार्थी क्षेत्रीय प्रश्नपत्र की स्थिति",
  NotoSansTamil: "தமிழ் மொழி கேள்வி பொருள் ஸ்ரீ கொடுக்கவும்",
  NotoSansBengali: "বাংলা শিক্ষার্থী প্রশ্নপত্র ক্ষেত্র কোনো স্ত্রী",
  NotoSansKannada: "ಕನ್ನಡ ವಿದ್ಯಾರ್ಥಿ ಪ್ರಶ್ನೆಪತ್ರಿಕೆ ಕ್ಷೇತ್ರ ಸ್ತ್ರೀ",
  NotoSansMalayalam: "മലയാളം വിദ്യാർത്ഥി ചോദ്യപേപ്പർ ക്ഷേത്രം സ്ത്രീ",
};

export function makeDoc(fonts, options = {}) {
  const doc = new jsPDF({ unit: "pt", orientation: "landscape", format: [560, 420], ...options });
  for (const name of fonts) addShapedFont(doc, name, "normal", fontBytes(name));
  if (fonts.length) doc.setFont(fonts[0], "normal");
  return doc;
}

let count = 0;
export function save(doc, name = `f${count++}`) {
  const file = path.join(tmp, `${name}.pdf`);
  fs.writeFileSync(file, Buffer.from(doc.output("arraybuffer")));
  return file;
}

export async function run(command, args) {
  const child = spawn(command, args, { env: { ...process.env, PYTHONUTF8: "1" } });
  child.stdin.end();
  const status = new Promise((resolve, reject) => {
    child.on("error", (error) => reject(new Error(`cannot run ${command}: ${error.message}`)));
    child.on("close", resolve);
  });
  const [code, stdout, stderr] = await Promise.all([status, readText(child.stdout), readText(child.stderr)]);
  return { status: code, stdout, stderr };
}

/** Run test/tools.py (needs Python with pymupdf, pypdfium2, pillow and fonttools). */
export async function python(...args) {
  const result = await run("python", ["-W", "ignore", path.join(root, "test", "tools.py"), ...args]);
  if (result.status !== 0) throw new Error(result.stderr);
  return JSON.parse(result.stdout);
}

export const squash = (text) => text.replace(/\s+/g, " ").trim();
