import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { milestoneArgs } from "./milestone-fixture.mjs";
test("real pack allows IndexedDB and preserves warning locations in external audit and manifest", () => {
  const root = fs.mkdtempSync(path.resolve("work/capability-pack-"));
  try {
    const runtime = path.join(root, "runtime");
    fs.mkdirSync(runtime);
    fs.writeFileSync(
      path.join(runtime, "index.html"),
      '<html><script src="app.js"></script></html>',
    );
    fs.writeFileSync(
      path.join(runtime, "app.js"),
      '\nconst db=globalThis.indexedDB;db.open("island")',
    );
    const output = path.join(root, "fixture.zip"),
      run = spawnSync(
        process.execPath,
        [
          "tools/pack.mjs",
          runtime,
          output,
          "--profile",
          "iqiyi",
          ...milestoneArgs(),
        ],
        { encoding: "utf8", windowsHide: true },
      );
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stderr, /PLATFORM_INDEXEDDB_STARTUP_REVIEW/);
    assert.ok(fs.existsSync(output));
    const audit = JSON.parse(fs.readFileSync(output + ".audit.json", "utf8")),
      manifest = JSON.parse(fs.readFileSync(output + ".manifest.json", "utf8"));
    assert.equal(audit.passed, true);
    assert.ok(
      audit.warnings.some((hit) => hit.file === "app.js" && hit.line === 2),
    );
    assert.ok(manifest.capabilityWarnings.length);
    assert.equal(manifest.files.length, 2);
    assert.ok(manifest.files.every((file) => !file.path.includes("audit")));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
