import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as esbuild from "esbuild";
import * as terser from "terser";
import { findPlatformCapabilityWarnings } from "../tools/platform-capability-check.mjs";
import { compactRuntime } from "../tools/modern-build.mjs";
import { auditRelease, packagePolicy } from "../tools/release-audit.mjs";
const storageWarnings = (source, options) =>
  findPlatformCapabilityWarnings(source, options).filter(
    (hit) => hit.code === "PLATFORM_INDEXEDDB_STARTUP_REVIEW",
  );
test("IndexedDB is permitted; access and aliases give startup guidance rather than rejection", () => {
  assert.equal(packagePolicy.project.indexedDBPolicy.allowed, true);
  for (const code of [
    'indexedDB.open("island")',
    "typeof indexedDB",
    "globalThis.indexedDB",
    'window["indexed"+"DB"].open("x")',
    'const d=self.indexedDB;d.open("x")',
    'const {indexedDB:db}=window;db.open("x")',
    'Reflect.get(window,"indexedDB").open("x")',
    "window.webkitIndexedDB",
  ]) {
    const hit = storageWarnings(code)[0];
    assert.ok(hit, code);
    assert.equal(hit.severity, "warning");
    assert.match(hit.detail, /启动阶段尽量不要读取/);
    assert.match(hit.detail, /未创建/);
    assert.match(hit.detail, /限时/);
    assert.match(hit.detail, /不能阻断/);
  }
  for (const code of [
    'const label="indexedDB.open";',
    "// indexedDB\nconst x=1",
    "function f(indexedDB){return indexedDB.open()}",
    "const adapter={indexedDB:null};adapter.indexedDB;",
    'bridge.call("Storage","get",{key:"x"})',
  ])
    assert.deepEqual(storageWarnings(code), [], code);
});
test("HTML executable handlers are inspected and reference timing is not presented as proven startup execution", () => {
  assert.ok(
    storageWarnings('<script>window.indexedDB.open("x")</script>', {
      file: "index.html",
    }).length,
  );
  assert.ok(
    storageWarnings(
      "<svg onload=\"window[&quot;indexedDB&quot;].open('x')\"/>",
      { file: "x.svg" },
    ).length,
  );
  assert.deepEqual(
    storageWarnings(
      '<script type="application/json">{"text":"indexedDB"}</script>',
      { file: "index.html" },
    ),
    [],
  );
  const hits = storageWarnings(
    'indexedDB.open("x");function background(){return indexedDB.open("x")}',
  );
  assert.equal(hits[0].executionContext, "top-level");
  assert.ok(hits.some((hit) => hit.executionContext === "function-body"));
  assert.ok(
    hits.every((hit) => hit.startupTiming === "not-proven-by-static-analysis"),
  );
});
test("actual build permits IndexedDB and warns only for the explicit native target", async () => {
  const root = fs.mkdtempSync(path.resolve("work/storage-build-"));
  try {
    const entryPoint = path.join(root, "entry.mjs");
    fs.writeFileSync(
      entryPoint,
      '\n\nglobalThis.cache=globalThis.indexedDB.open("local")',
    );
    const result = await compactRuntime({
      esbuild,
      terser,
      root,
      entryPoint,
      targets: ["es2020"],
      profile: { target: "iqiyi", textProtection: false },
    });
    assert.ok(result.code.includes("indexedDB"));
    const report = result.report.platformCapabilities;
    assert.ok(report.warnings.length);
    assert.ok(
      report.sourceWarnings.some(
        (hit) => hit.file === entryPoint && hit.line === 3,
      ),
    );
    assert.equal(report.requiresReview, true);
    const browser = await compactRuntime({
      esbuild,
      terser,
      root,
      entryPoint,
      targets: ["es2020"],
    });
    assert.equal(browser.report.platformCapabilities.enabled, false);
    assert.deepEqual(browser.report.platformCapabilities.warnings, []);
    fs.writeFileSync(path.join(root, "index.html"), "<html></html>");
    fs.writeFileSync(path.join(root, "app.js"), result.code);
    fs.rmSync(entryPoint);
    const audit = auditRelease(root);
    assert.equal(audit.passed, true, JSON.stringify(audit.issues));
    assert.ok(audit.warnings.length);
    assert.equal(audit.issues.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
