import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));

/** Bundle an entry for browsers and put harfbuzz.wasm beside it, where harfbuzzjs looks for it. */
export async function bundle(contents, outdir, external = []) {
  await build({
    stdin: { contents, resolveDir: root },
    outfile: path.join(outdir, "bundle.js"),
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    external: ["module", ...external],
    logLevel: "error",
  });
  fs.copyFileSync(path.join(root, "node_modules/harfbuzzjs/dist/harfbuzz.wasm"), path.join(outdir, "harfbuzz.wasm"));
}
