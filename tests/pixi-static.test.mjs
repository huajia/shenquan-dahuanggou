import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { pixiStaticPlugin } from "../tools/pixi-static-build.mjs";
import { findDynamicExecution } from "../tools/dynamic-execution-check.mjs";
const require = createRequire(import.meta.url);
test("installed Pixi static implementations build without dynamic functions and require upstream initialization", async () => {
  const main = require.resolve("pixi.js"),
    root = path.resolve(path.dirname(main), "..");
  const body =
    "import {WebGLRenderer,Container,Graphics,BlurFilter} from 'pixi.js';globalThis.pixiFixture={WebGLRenderer,Container,Graphics,BlurFilter};";
  const options = {
    stdin: { contents: body, resolveDir: path.resolve(".") },
    bundle: true,
    write: false,
    format: "iife",
    minify: true,
    plugins: [pixiStaticPlugin({ packageRoot: root })],
    logLevel: "silent",
  };
  await assert.rejects(build(options), /Import pixi.js\/unsafe-eval/);
  const result = await build({
    ...options,
    stdin: {
      ...options.stdin,
      contents: "import 'pixi.js/unsafe-eval';" + body,
    },
  });
  assert.deepEqual(findDynamicExecution(result.outputFiles[0].text), []);
});
