import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { inflateRawSync, crc32 } from "node:zlib";
import { qaDependency } from "../tools/qa/dependencies.mjs";
import {
  freeNames,
  readOfficialPreview,
} from "../tools/official-preview-runtime.mjs";
import { previewInput } from "../tools/qa/preview-input.mjs";
test("preview dependency selection respects lexical scope, shadowing and initialization references", () => {
  const ast = qaDependency("acorn").parse(
    "function check(input){const value=input;for(var i=0;i<value.length;i++){table[i]=map(value[i]);}return formatter(value,limits.max)}",
    { ecmaVersion: "latest" },
  );
  assert.deepEqual([...freeNames(ast)].sort(), [
    "formatter",
    "limits",
    "map",
    "table",
  ]);
});
test("preview input is a byte-preserving in-memory ZIP and does not touch runtime", () => {
  const root = fs.mkdtempSync(path.resolve("work/preview-input-test-"));
  fs.writeFileSync(path.join(root, "index.html"), "原样入口");
  fs.writeFileSync(path.join(root, "data.json"), "{}");
  const before = fs.readdirSync(root),
    result = previewInput(root);
  let offset = 0,
    seen = 0;
  while (result.bytes.readUInt32LE(offset) === 0x04034b50) {
    const size = result.bytes.readUInt32LE(offset + 18),
      nameLength = result.bytes.readUInt16LE(offset + 26),
      extra = result.bytes.readUInt16LE(offset + 28),
      name = result.bytes
        .subarray(offset + 30, offset + 30 + nameLength)
        .toString(),
      start = offset + 30 + nameLength + extra,
      data = inflateRawSync(result.bytes.subarray(start, start + size));
    assert.deepEqual(data, fs.readFileSync(path.join(root, name)));
    assert.equal(crc32(data), result.bytes.readUInt32LE(offset + 14));
    offset = start + size;
    seen++;
  }
  assert.equal(seen, 2);
  assert.deepEqual(fs.readdirSync(root), before);
});
test("official runtime cache rejects modified files rather than returning a simulated replacement", () => {
  const root = fs.mkdtempSync(path.resolve("work/official-cache-test-"));
  fs.writeFileSync(
    path.join(root, "manifest.json"),
    JSON.stringify({ revision: { module: "unexpected" } }),
  );
  assert.throws(() => readOfficialPreview(root), /revision/);
  assert.equal(readOfficialPreview(path.join(root, "absent")), null);
});
