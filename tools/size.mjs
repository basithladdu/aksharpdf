// Size that this package adds to a browser app that already ships jsPDF.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { bundle } from "./bundle.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aksharpdf-size-"));
await bundle('export * from "./src/index.js"', dir);
const kb = (n) => `${(n / 1000).toFixed(1)} kB`;
const total = [0, 0, 0];
for (const name of ["bundle.js", "harfbuzz.wasm"]) {
  const data = fs.readFileSync(path.join(dir, name));
  const sizes = [data.length, gzipSync(data, { level: 9 }).length, brotliCompressSync(data).length];
  sizes.forEach((size, i) => (total[i] += size));
  console.log(`${name}: ${kb(sizes[0])} raw, ${kb(sizes[1])} gzip, ${kb(sizes[2])} brotli`);
}
console.log(`total: ${kb(total[0])} raw, ${kb(total[1])} gzip, ${kb(total[2])} brotli`);
fs.rmSync(dir, { recursive: true });
