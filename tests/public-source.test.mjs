import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  inspectPublicFile,
  checkPublicSource,
} from "../tools/check-public-source.mjs";

const work = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../work",
);
const fakeKey = ["sk", "A".repeat(32)].join("-");

test("source checks report locations without disclosing credential values", () => {
  const result = inspectPublicFile(
    "nested/config.py",
    Buffer.from('first line\napi_key = "' + fakeKey + '"\n'),
  );
  assert.ok(
    result.some((issue) => issue.rule === "api-key" && issue.line === 2),
  );
  assert.ok(result.some((issue) => issue.rule === "literal-credential"));
  assert.equal(JSON.stringify(result).includes(fakeKey), false);
  assert.deepEqual(
    inspectPublicFile(
      ".env.example",
      Buffer.from('API_KEY="YOUR_API_KEY_HERE"'),
    ),
    [],
  );
});

test("encrypted credentials, environment files and archives are private even without literal tokens", () => {
  for (const name of [
    ".env",
    ".env.production",
    "nested/session.dpapi",
    "credentials/state.json",
    "old.zip",
    "app.local.json",
  ]) {
    assert.ok(
      inspectPublicFile(name, Buffer.from("encrypted or local state")).some(
        (issue) => issue.rule === "private-or-generated-file",
      ),
      name,
    );
  }
});

test("ignored local files still fail the check if they are tracked by Git", () => {
  fs.mkdirSync(work, { recursive: true });
  const root = fs.mkdtempSync(path.join(work, "public-source-"));
  try {
    fs.mkdirSync(path.join(root, "work"));
    fs.writeFileSync(
      path.join(root, "public.mjs"),
      "export const ready = true;",
    );
    fs.writeFileSync(path.join(root, "work/state.txt"), fakeKey);
    assert.equal(checkPublicSource(root, { trackedFiles: [] }).passed, true);
    const result = checkPublicSource(root, {
      trackedFiles: ["work/state.txt"],
    });
    assert.equal(result.passed, false);
    assert.ok(
      result.issues.some((issue) => issue.rule === "tracked-local-file"),
    );
    assert.ok(result.issues.some((issue) => issue.rule === "api-key"));
    assert.equal(JSON.stringify(result).includes(fakeKey), false);
  } finally {
    assert.equal(path.dirname(fs.realpathSync(root)), fs.realpathSync(work));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("public engine source contains no matching credentials or private files", () => {
  const result = checkPublicSource();
  assert.deepEqual(result.issues, []);
  assert.equal(result.passed, true);
});

test("source check catches personal interpreter paths without restricting portable drive choices", () => {
  const source =
    "python=" +
    JSON.stringify(["D:", "Story-Migrated", ".venv", "python.exe"].join("/"));
  assert.ok(
    inspectPublicFile("tool.py", Buffer.from(source)).some(
      (i) => i.rule === "personal-machine-path",
    ),
  );
  assert.deepEqual(
    inspectPublicFile("tool.py", Buffer.from('python="python"')),
    [],
  );
});
