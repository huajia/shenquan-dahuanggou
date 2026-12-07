import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  writeVersionedRelease,
  versionedReleasePlugin,
} from "../tools/vite-release.mjs";
import { auditReleaseUpdate } from "../tools/release-update.mjs";
import { validRelease, validReleasePath } from "../src/release-monitor.mjs";
const work = fileURLToPath(new URL("../work/", import.meta.url));
test("Vite output binds a complete resource inventory to nested hashed entries and detects stale bytes", () => {
  const root = fs.mkdtempSync(path.join(work, "vite-release-"));
  try {
    fs.mkdirSync(path.join(root, "assets"));
    fs.writeFileSync(
      path.join(root, "assets/index-HASH_123.js"),
      "globalThis.ready=true;",
    );
    fs.writeFileSync(path.join(root, "assets/index-STYLE_12.css"), "body{}");
    fs.writeFileSync(
      path.join(root, "assets/image-IMAGE123.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
    );
    fs.writeFileSync(
      path.join(root, "index.html"),
      '<link href="./assets/index-STYLE_12.css"><script type="module" src="./assets/index-HASH_123.js"></script>',
    );
    const descriptor = writeVersionedRelease({
      directory: root,
      project: "island",
      buildInfo: { id: "island-0.2.0-one", version: "0.2.0" },
      entry: "assets/index-HASH_123.js",
      stylesheet: "assets/index-STYLE_12.css",
    });
    assert.equal(descriptor.resources.length, 4);
    assert.equal(validRelease(descriptor, "island"), true);
    assert.deepEqual(auditReleaseUpdate(root), []);
    assert.ok(
      descriptor.resources.every((item) => !path.isAbsolute(item.file)),
    );
    assert.ok(
      !descriptor.resources.some((item) => item.file === "release.json"),
    );
    fs.appendFileSync(path.join(root, "assets/image-IMAGE123.svg"), "changed");
    assert.equal(auditReleaseUpdate(root)[0].code, "RELEASE_UPDATE_INVALID");
  } finally {
    assert.equal(path.dirname(fs.realpathSync(root)), fs.realpathSync(work));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test("source identity changes for resources even when the package version is unchanged; development checks stay disabled", () => {
  const root = fs.mkdtempSync(path.join(work, "vite-identity-"));
  try {
    fs.writeFileSync(path.join(root, "source.js"), "one");
    const options = {
      root,
      project: "island",
      version: "0.2.0",
      inputs: ["source.js"],
    };
    const identity = (command) => {
      const plugin = versionedReleasePlugin(options);
      plugin.config({}, { command });
      return JSON.parse(
        plugin
          .load(plugin.resolveId("virtual:release-info"))
          .slice("export default ".length, -1),
      );
    };
    const first = identity("build");
    assert.deepEqual(identity("build"), first);
    assert.equal(identity("serve").enabled, false);
    fs.writeFileSync(path.join(root, "source.js"), "two");
    assert.notEqual(identity("build").buildId, first.buildId);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test("versioned resource paths cannot escape the work or add protocols and malformed inventories are refused", () => {
  for (const file of [
    "../x.js",
    "assets/../../x.js",
    "https://example.test/a.js",
    "/assets/a.js",
    "assets/a.js?x=1",
    "assets/%2e%2e/a.js",
    "assets\\a.js",
  ])
    assert.equal(validReleasePath(file, "js"), false, file);
  assert.equal(validReleasePath("assets/index-BL18jgKm.js", "js"), true);
  const base = {
    schema: 1,
    project: "island",
    buildId: "current",
    version: "0.2.0",
    entry: "assets/index-HASH_123.js",
    entryBytes: 1,
    entrySha256: "a".repeat(64),
  };
  for (const resources of [
    [null],
    [{ file: "../asset.png", bytes: 1, sha256: "a".repeat(64) }],
    Array(1001).fill({ file: "a.png", bytes: 1, sha256: "a".repeat(64) }),
  ])
    assert.equal(validRelease({ ...base, resources }, "island"), false);
});
