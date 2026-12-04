import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  auditRelease,
  packagePolicy,
  browserPolicy,
} from "../tools/release-audit.mjs";
import { checkFileFormat } from "../tools/file-format-check.mjs";
import { runtimeFiles } from "../tools/runtime-files.mjs";
function fixture(run) {
  const root = fs.mkdtempSync(path.resolve("work/package-"));
  try {
    fs.writeFileSync(
      path.join(root, "index.html"),
      "<!doctype html><html>游戏 example</html>",
    );
    return run(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
test("dated platform profile allows game text and retains all copyright notices; word rules are opt-in", () =>
  fixture((root) => {
    assert.equal(packagePolicy.official.allowedExtensions.length, 18);
    assert.match(packagePolicy.scope, /Historical/);
    fs.mkdirSync(path.join(root, "v"));
    fs.writeFileSync(
      path.join(root, "v", "LICENSE.txt"),
      "Example copyright game",
    );
    const result = auditRelease(root);
    assert.equal(result.passed, true, JSON.stringify(result.issues));
    assert.equal(result.fileCount, 2);
    assert.equal(runtimeFiles(root).length, 2);
    const custom = {
      ...packagePolicy,
      project: { ...packagePolicy.project, forbiddenWords: ["game", "游戏"] },
    };
    assert.ok(
      auditRelease(root, { policy: custom }).issues.some(
        (i) => i.code === "FORBIDDEN_WORD",
      ),
    );
  }));
test("browser profile admits .mjs while blocking native workers and dynamic execution", () =>
  fixture((root) => {
    fs.writeFileSync(path.join(root, "app.mjs"), 'new Worker("task.js")');
    const report = auditRelease(root, { policy: browserPolicy });
    assert.ok(
      report.issues.some((i) => i.code === "PLATFORM_UNSUPPORTED_WORKER"),
    );
    assert.ok(!report.issues.some((i) => i.code === "UNSUPPORTED_EXTENSION"));
    fs.writeFileSync(path.join(root, "app.mjs"), 'new Function("return 1")');
    assert.ok(!auditRelease(root, { policy: browserPolicy }).passed);
  }));
test("renamed binary, bad JSON, encoded script URLs, missing entry and development files fail", () =>
  fixture((root) => {
    fs.writeFileSync(path.join(root, "bad.png"), "not a picture");
    fs.writeFileSync(path.join(root, "bad.json"), "{broken");
    fs.writeFileSync(
      path.join(root, "bad.js"),
      'const url="java' + 'script:";',
    );
    fs.mkdirSync(path.join(root, "node_modules"));
    fs.writeFileSync(
      path.join(root, "node_modules", "example.js"),
      "const x=1",
    );
    const report = auditRelease(root);
    for (const code of [
      "FORMAT_MISMATCH",
      "FORBIDDEN_PSEUDO_PROTOCOL",
      "DEVELOPMENT_FILE",
    ])
      assert.ok(
        report.issues.some((i) => i.code === code),
        code,
      );
    assert.equal(checkFileFormat(".json", Buffer.from('{"ok":true}')).ok, true);
    fs.unlinkSync(path.join(root, "index.html"));
    assert.ok(
      auditRelease(root).issues.some((i) => i.code === "MISSING_INDEX"),
    );
  }));
