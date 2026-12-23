// The esbuild bundle in headless Chrome. Set CHROME to the browser if it is not in a usual place.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { bundle } from "../tools/bundle.mjs";
import { pdfjs } from "./extractors.mjs";
import { SAMPLES, fontFile, python, squash, tmp } from "./helpers.mjs";

const chrome = [
  process.env.CHROME,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((file) => file && fs.existsSync(file));
const text = SAMPLES.NotoSansTelugu;

test("the browser bundle writes the same correct PDF", { skip: !chrome && "Chrome not found; set CHROME" }, async () => {
  const dir = path.join(tmp, "browser");
  fs.mkdirSync(dir);
  await bundle(
    `import { jsPDF } from "jspdf";
     import { addShapedFont, drawShapedText } from "./src/index.js";
     const doc = new jsPDF({ unit: "pt", orientation: "landscape", format: [560, 420] });
     const font = await (await fetch("font.ttf")).arrayBuffer();
     addShapedFont(doc, "T", "normal", font);
     doc.setFont("T", "normal").setFontSize(20);
     drawShapedText(doc, ${JSON.stringify(text)}, 20, 60);
     await fetch("done", { method: "POST", body: doc.output("arraybuffer") });`,
    dir,
  );
  fs.copyFileSync(fontFile("NotoSansTelugu"), path.join(dir, "font.ttf"));
  fs.writeFileSync(
    path.join(dir, "index.html"),
    `<!doctype html><meta charset="utf-8"><script>
     const report = (e) => fetch("failed", { method: "POST", body: String(e.message || e.reason) });
     addEventListener("error", report); addEventListener("unhandledrejection", report);
     </script><script type="module" src="bundle.js"></script>`,
  );

  let finish;
  const posted = new Promise((resolve) => (finish = resolve));
  const types = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm" };
  const server = http.createServer(async (request, response) => {
    const name = request.url === "/" ? "index.html" : path.basename(request.url);
    if (request.method === "POST") {
      const parts = [];
      for await (const part of request) parts.push(part);
      response.end();
      finish({ name, body: Buffer.concat(parts) });
    } else if (fs.existsSync(path.join(dir, name))) {
      response.setHeader("content-type", types[path.extname(name)] ?? "application/octet-stream");
      response.end(fs.readFileSync(path.join(dir, name)));
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const abort = new AbortController();
  const flags = ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${path.join(dir, "profile")}`];
  const browser = promisify(execFile)(chrome, [...flags, `http://127.0.0.1:${server.address().port}/`], {
    signal: abort.signal,
  }).catch(() => {});
  const timer = setTimeout(() => finish({ name: "timeout", body: "" }), 120000);
  const { name, body } = await posted;
  clearTimeout(timer);
  abort.abort();
  await browser;
  server.closeAllConnections();
  server.close();

  assert.equal(name, "done", `browser: ${name} ${body}`);
  const file = path.join(tmp, "browser.pdf");
  fs.writeFileSync(file, body);
  assert.equal(squash(await pdfjs(file)), text);
  assert.ok((await python("compare", file, fontFile("NotoSansTelugu"), text, "20")).mismatch < 0.01);
});
