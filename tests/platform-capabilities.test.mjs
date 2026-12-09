import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  findPlatformCapabilityWarnings as warnings,
  capabilityPolicy,
} from "../tools/platform-capability-check.mjs";
import { auditRelease, browserPolicy } from "../tools/release-audit.mjs";
import { auditPlatform } from "../tools/platform-audit.mjs";

test("documented native methods pass and unknown or dynamic calls have distinct warnings", () => {
  for (const [group, methods] of Object.entries(capabilityPolicy.nativeMethods))
    for (const method of methods)
      assert.deepEqual(
        warnings(
          `iqiyi.nativeCallback(${JSON.stringify(group)},${JSON.stringify(method)},{},cb)`,
        ),
        [],
        group + "." + method,
      );
  for (const source of [
    'iqiyi.nativeCallback("Device","typo",{})',
    'const {nativeCallback:call}=window.iqiyi;call("Custom","unknown",{})',
    'Reflect.apply(iqiyi.nativeCallback,iqiyi,["Device","typo",{}])',
    'iqiyi.nativeCallback.call(iqiyi,"Device","typo",{})',
    'api.nativeCallback.call(api,"Device","typo",{})',
    'bridge.call("Device","typo",{})',
  ])
    assert.ok(
      warnings(source).some((hit) => hit.code === "PLATFORM_API_UNDOCUMENTED"),
      source,
    );
  assert.ok(
    warnings("iqiyi.nativeCallback(group,method,params)").some(
      (hit) => hit.code === "PLATFORM_API_DYNAMIC_REVIEW",
    ),
  );
  assert.match(capabilityPolicy.sourceSha256, /^[a-f0-9]{64}$/);
});
test("browser routes, aliases, static keys and optional access retain source locations", () => {
  for (const source of [
    "navigator.geolocation.getCurrentPosition(cb)",
    'const n=navigator;n["vi"+"brate"](20)',
    "window.navigator?.share({})",
    "const {clipboard:c}=navigator;c.writeText(text)",
    'Reflect.get(navigator,"bluetooth").requestDevice({})',
    'const N=Notification;new N("hi")',
    'screen.orientation.lock("landscape")',
    'addEventListener("deviceorientation",cb)',
  ])
    assert.ok(warnings(source).length, source);
  const hit = warnings("\n\n  navigator.geolocation.getCurrentPosition(cb)", {
    file: "vendor/feature.js",
  })[0];
  assert.equal(hit.line, 3);
  assert.equal(hit.column, 3);
  assert.equal(hit.file, "vendor/feature.js");
  assert.ok(hit.snippet.includes("getCurrentPosition"));
  assert.ok(hit.policySource.endsWith("#s3-4"));
  assert.ok(
    warnings("navigator[key]()").some(
      (hit) => hit.code === "PLATFORM_DYNAMIC_MEMBER_REVIEW",
    ),
  );
});
test("supported rendering, data and shadowed names do not become unsupported permissions", () => {
  for (const source of [
    'fetch("image.png")',
    "new Blob([bytes])",
    "URL.createObjectURL(blob)",
    'document.createElement("canvas").getContext("webgl")',
    'sessionStorage.getItem("x")',
    'caches.open("media")',
    'document.cookie="x=y"',
    "const reader=new FileReader()",
    "function f(navigator,Notification){return navigator.share()+new Notification()}",
    'const data={clipboard:"x",indexedDB:null};data.clipboard',
    "class A{Notification(){};indexedDB(){}}",
    'const text="navigator.geolocation indexedDB Notification"',
    "// navigator.share()\nconst x=1",
  ])
    assert.deepEqual(warnings(source), [], source);
  const capture = warnings(
    "navigator.mediaDevices.getUserMedia({audio:true})",
  )[0];
  assert.equal(capture.code, "PLATFORM_CAPTURE_AUTH_REVIEW");
  assert.match(capture.detail, /官方允许授权后取流/);
});
test("vendor and encoded resources warn without changing browser profile or hard-gate success", () => {
  const root = fs.mkdtempSync(path.resolve("work/capability-audit-"));
  try {
    fs.mkdirSync(path.join(root, "vendor"));
    fs.writeFileSync(
      path.join(root, "index.html"),
      '<html><script src="vendor/feature.js"></script><script type="application/json">{"hint":"navigator.bluetooth"}</script></html>',
    );
    fs.writeFileSync(
      path.join(root, "vendor/feature.js"),
      "\n navigator.bluetooth.requestDevice({})",
    );
    fs.writeFileSync(
      path.join(root, "icon.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" onload="navigator[&quot;clipboard&quot;].readText()"/>',
    );
    const report = auditRelease(root);
    assert.equal(report.passed, true, JSON.stringify(report.issues));
    assert.ok(
      report.warnings.some(
        (hit) => hit.file === "vendor/feature.js" && hit.line === 2,
      ),
    );
    assert.ok(report.warnings.some((hit) => hit.file === "icon.svg"));
    assert.equal(report.platformCapabilities.requiresReview, true);
    assert.deepEqual(
      auditRelease(root, { policy: browserPolicy }).warnings,
      [],
    );
    assert.deepEqual(auditPlatform(root).warnings, []);
    assert.ok(auditPlatform(root, { target: "iqiyi" }).warnings.length);
    assert.throws(
      () => auditPlatform(root, { target: "other" }),
      /Unknown target/,
    );
    const encoded = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>indexedDB.open("x")</script></svg>',
      ).toString("base64"),
      embedded = warnings(
        '\nconst image="data:image/svg+xml;base64,' + encoded + '"',
        { file: "app.js" },
      ),
      hit = embedded.find(
        (hit) => hit.code === "PLATFORM_INDEXEDDB_STARTUP_REVIEW",
      );
    assert.ok(hit);
    assert.equal(hit.file, "app.js");
    assert.equal(hit.line, 2);
    assert.equal(hit.decodedLocation.line, 1);
    assert.ok(hit.decodedResource.sha256);
    const outer = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/svg+xml;base64,' +
          encoded +
          '"/></svg>',
      ).toString("base64"),
      nested = warnings(
        '\n\nconst image="data:image/svg+xml;base64,' + outer + '"',
        { file: "app.js" },
      ).find((hit) => hit.code === "PLATFORM_INDEXEDDB_STARTUP_REVIEW");
    assert.equal(nested.line, 3);
    assert.equal(nested.decodedLocation.line, 1);
    assert.equal(nested.decodedResourceChain.length, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test("unparsed code and excessive embedded depth require review instead of silent approval", () => {
  assert.ok(
    warnings("function {").some(
      (hit) => hit.code === "PLATFORM_CAPABILITY_INSPECTION_INCOMPLETE",
    ),
  );
  let source = 'indexedDB.open("x")';
  for (let i = 0; i < 4; i++)
    source =
      'const js="data:text/javascript;base64,' +
      Buffer.from(source).toString("base64") +
      '"';
  assert.ok(
    warnings(source).some((hit) => hit.code === "PLATFORM_INLINE_CODE_REVIEW"),
  );
});
