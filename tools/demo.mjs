// Builds the live test page into demo/dist. The page runs the package itself, not a copy.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "./bundle.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = path.join(root, "demo/dist");
const samples = JSON.parse(fs.readFileSync(path.join(root, "test/langs.json"), "utf8"));
// The Universal Declaration of Human Rights where we have it, else names of languages from CLDR.
const sample = (id) => samples.find((l) => l.id === id).lines.at(-1);
const langs = [
  ["te", "Telugu", "Telugu", "NotoSansTelugu", "శ్రీకాకుళం విద్యార్థి ప్రశ్నపత్రం క్షేత్రం స్త్రీ"],
  ["hi", "Hindi", "Devanagari", "NotoSansDevanagari", "हिन्दी विद्यार्थी क्षेत्रीय प्रश्नपत्र की स्थिति"],
  ["ur", "Urdu", "Arabic", "NotoNastaliqUrdu", sample("ur"), true],
  ["ta", "Tamil", "Tamil", "NotoSansTamil", "தமிழ் மாணவர் கொண்டு கேள்வி போட்டி"],
  ["bn", "Bengali", "Bengali", "NotoSansBengali", "বাংলা শিক্ষার্থী প্রশ্নপত্র ক্ষেত্র কোনো"],
  ["pa", "Punjabi", "Gurmukhi", "NotoSansGurmukhi", sample("pa")],
  ["or", "Odia", "Oriya", "NotoSansOriya", sample("or")],
  ["si", "Sinhala", "Sinhala", "NotoSansSinhala", sample("si")],
  ["my", "Burmese", "Myanmar", "NotoSansMyanmar", sample("my")],
  ["km", "Khmer", "Khmer", "NotoSansKhmer", sample("km")],
  ["bo", "Tibetan", "Tibetan", "NotoSerifTibetan", sample("bo")],
  ["he", "Hebrew", "Hebrew", "NotoSansHebrew", sample("he"), true],
].map(([id, name, script, font, text, rtl = false]) => ({ id, name, script, font, text, rtl }));

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "fonts"), { recursive: true });
const main = fs.readFileSync(path.join(root, "demo/main.js"), "utf8");
await bundle(main.replace("../src/", "./src/").replace("__LANGS__", JSON.stringify(langs)), out);
fs.copyFileSync(path.join(root, "node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs"), path.join(out, "pdf.worker.mjs"));
fs.copyFileSync(path.join(root, "demo/index.html"), path.join(out, "index.html"));
for (const font of ["NotoSans", ...langs.map((l) => l.font)]) {
  fs.copyFileSync(path.join(root, `fonts/${font}-Regular.ttf`), path.join(out, `fonts/${font}-Regular.ttf`));
}
for (const licence of ["OFL.txt", "OFL-new-fonts.txt"]) {
  fs.copyFileSync(path.join(root, "fonts", licence), path.join(out, "fonts", licence));
}
fs.writeFileSync(path.join(out, ".nojekyll"), "");
