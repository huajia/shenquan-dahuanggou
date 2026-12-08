import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createClassicModule,
  publishClassicModule,
} from "../src/classic-module.mjs";
import { compactRuntime } from "../tools/modern-build.mjs";
import { nestedServer } from "../tools/qa/browser.mjs";
import { playwright } from "../tools/qa/dependencies.mjs";
const engine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
  require = createRequire(import.meta.url);
function harness(append) {
  const scripts = [],
    document = {
      createElement() {
        const script = {
          remove() {
            this.removed = true;
          },
        };
        scripts.push(script);
        return script;
      },
      head: { append },
    };
  return { document, scripts };
}

test("classic entries deduplicate loads, recover safely and keep a cancelled caller from cancelling other consumers", async () => {
  let attempts = 0;
  const h = harness((script) => {
    attempts++;
    setTimeout(() => {
      if (attempts === 1) script.onerror?.();
      else {
        h.document.currentScript = script;
        publishClassicModule({ value: 7 }, h.document);
        script.onload?.();
      }
    }, 2);
  });
  const feature = createClassicModule({
    url: "./chunks/editor.js",
    document: h.document,
    retryDelays: [0],
  });
  const controller = new AbortController(),
    cancelled = feature.load({ signal: controller.signal }),
    ready = feature.load();
  controller.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  const exports = await ready;
  assert.equal(exports.value, 7);
  assert.equal(attempts, 2);
  assert.equal(await feature.load(), exports);
  assert.ok(h.scripts.every((s) => s.removed));
  feature.dispose();
  await assert.rejects(feature.load(), { name: "AbortError" });
});

test("timeout, malformed exports and disposal reject; a late removed script cannot publish or run an activation factory", async () => {
  const h = harness(() => {}),
    feature = createClassicModule({
      url: "./feature.js",
      document: h.document,
      timeoutMs: 5,
      autoRetry: false,
    });
  await assert.rejects(feature.load(), /timed out/);
  h.document.currentScript = h.scripts[0];
  assert.equal(publishClassicModule({ value: 8 }, h.document), false);
  feature.dispose();
  const malformed = harness((script) => setTimeout(() => script.onload?.(), 0)),
    bad = createClassicModule({
      url: "./bad.js",
      document: malformed.document,
      autoRetry: false,
    });
  await assert.rejects(bad.load(), /did not publish/);
  bad.dispose();
  const stopped = harness(() => {}),
    own = createClassicModule({
      url: "./later.js",
      document: stopped.document,
    });
  const pending = own.load();
  await new Promise((r) => setTimeout(r, 0));
  own.dispose();
  await assert.rejects(pending, { name: "AbortError" });
  assert.ok(stopped.scripts[0].removed);
});
