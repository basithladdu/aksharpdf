import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { root, run } from "./helpers.mjs";

test("src/index.d.ts compiles in strict mode and rejects wrong calls", async () => {
  const { status, stdout, stderr } = await run(process.execPath, [
    path.join(root, "node_modules/typescript/lib/tsc.js"),
    ..."--noEmit --strict --target es2022 --module nodenext --lib es2022,dom".split(" "),
    path.join(root, "test/types.ts"),
  ]);
  assert.equal(status, 0, stdout + stderr);
});
