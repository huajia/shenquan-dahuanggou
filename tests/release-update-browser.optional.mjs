import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { compactRuntime } from "../tools/modern-build.mjs";
import {
  planVersionedAssets,
  copyVersionedAssets,
  finalizeReleaseUpdate,
  buildBootReleaseGuard,
} from "../tools/release-update.mjs";
import { auditRelease } from "../tools/release-audit.mjs";
import { chromium } from "playwright";
const engine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
  work = path.join(engine, "work/version-update"),
  require = createRequire(import.meta.url),
  esbuild = require("esbuild"),
  terser = require("terser");
const importUrl = (name) => pathToFileURL(path.join(engine, "src", name)).href;
const versions = {};
for (const [id, color] of [
  ["first", "red"],
  ["second", "blue"],
]) {
  const root = path.join(work, "fixture-" + id),
    runtime = path.join(root, "runtime");
  if (fs.existsSync(root)) {
    assert.equal(path.dirname(fs.realpathSync(root)), fs.realpathSync(work));
    fs.rmSync(root, { recursive: true, force: true });
  }
  fs.mkdirSync(path.join(root, "assets"), { recursive: true });
  fs.mkdirSync(runtime, { recursive: true });
  fs.writeFileSync(
    path.join(root, "assets/picture.svg"),
    `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="${color}"/></svg>`,
  );
  const plan = planVersionedAssets({ root }),
    buildInfo = { id, version: "1.0.0" };
  copyVersionedAssets(plan, runtime);
  const entry = `import{configureAssetRevisions,resolveAssetURL}from ${JSON.stringify(importUrl("asset-revisions.mjs"))};import{createReleaseMonitor}from ${JSON.stringify(importUrl("release-monitor.mjs"))};
configureAssetRevisions(${JSON.stringify(plan.map)},{revision:${JSON.stringify(id)}});window.current=${JSON.stringify(id)};window.playing=true;document.querySelector('img').src=resolveAssetURL('./assets/picture.svg');
const notice=document.getElementById('update-notice'),copy=document.getElementById('update-copy'),button=document.getElementById('update-reload');
const monitor=createReleaseMonitor({project:'test-work',buildId:${JSON.stringify(id)},intervalMs:1000,canReload:()=>!window.playing,beforeReload:()=>{console.log('test-save-hook');},onChange:state=>{notice.hidden=!state.available;copy.textContent=state.requested?'本轮结束后更新':'发现新版本';button.disabled=state.requested;}});
button.addEventListener('click',()=>{void monitor.requestReload();});document.getElementById('finish').onclick=()=>{window.playing=false;void monitor.safePoint();};monitor.start();document.dispatchEvent(new Event('startup-initialized'));`;
  fs.writeFileSync(path.join(root, "entry.mjs"), entry);
  const packed = await compactRuntime({
    esbuild,
    terser,
    root,
    entryPoint: "entry.mjs",
    targets: ["chrome110", "safari15.4"],
    profile: { id: "version-fixture", textProtection: false },
  });
  fs.writeFileSync(path.join(runtime, "app.js"), packed.code);
  fs.writeFileSync(
    path.join(runtime, "styles.css"),
    "[hidden]{display:none}body{font:16px sans-serif}img{width:50px;height:50px}",
  );
  const boot = await buildBootReleaseGuard({
    esbuild,
    root,
    project: "test-work",
    buildInfo,
    targets: ["chrome110", "safari15.4"],
  });
  fs.writeFileSync(
    path.join(runtime, "index.html"),
    `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="styles.css"><img><div id="update-notice" hidden><span id="update-copy"></span><button id="update-reload">重新载入</button></div><button id="finish">Finish round</button><script>${boot}</script><script data-startup-entry src="app.js"></script>`,
  );
  const descriptor = finalizeReleaseUpdate({
    root: runtime,
    project: "test-work",
    buildInfo,
    assetMap: plan.map,
  });
  const audit = auditRelease(runtime);
  assert.equal(audit.passed, true, JSON.stringify(audit.issues));
  versions[id] = { root: runtime, descriptor, map: plan.map };
}
let deployed = "first",
  corrupt = false,
  missingOld = false;
const requests = [],
  saveHooks = [];
const server = http.createServer((request, response) => {
  const url = new URL(request.url, "http://local"),
    name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  requests.push({ deployed, path: url.pathname, query: url.search });
  let file = path.join(versions[deployed].root, name);
  if (!fs.existsSync(file) && !missingOld) {
    const old = path.join(versions.first.root, name);
    if (fs.existsSync(old)) file = old;
  }
  if (!fs.existsSync(file)) {
    response.writeHead(404);
    response.end();
    return;
  }
  response.setHeader(
    "Cache-Control",
    name === "release.json" ? "no-store" : "public,max-age=31536000,immutable",
  );
  response.setHeader(
    "content-type",
    name.endsWith(".js")
      ? "text/javascript"
      : name.endsWith(".css")
        ? "text/css"
        : name.endsWith(".svg")
          ? "image/svg+xml"
          : name.endsWith(".json")
            ? "application/json"
            : "text/html",
  );
  response.end(
    corrupt && name === versions.second.descriptor.entry
      ? "broken"
      : fs.readFileSync(file),
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = "http://127.0.0.1:" + server.address().port;
let browser;
try {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.QA_BROWSER_CHANNEL
      ? { channel: process.env.QA_BROWSER_CHANNEL }
      : {}),
  });
  const context = await browser.newContext(),
    page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.text() === "test-save-hook") saveHooks.push(message.text());
  });
  await page.goto(base + "/?qa=1#round");
  await page.waitForFunction(
    () => window.current === "first" && document.querySelector("img").complete,
  );
  await page.waitForTimeout(80);
  assert.equal(await page.locator("#update-notice").isVisible(), false);
  // Publish a corrupt entry first: it must not invite the player to reload.
  deployed = "second";
  corrupt = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForTimeout(250);
  assert.equal(await page.locator("#update-notice").isVisible(), false);
  corrupt = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForSelector("#update-notice:not([hidden])");
  await page.locator("#update-reload").click();
  assert.equal(await page.evaluate(() => window.current), "first");
  assert.equal(
    await page.locator("#update-copy").textContent(),
    "本轮结束后更新",
  );
  const navigated = page.waitForURL(
    (url) => url.searchParams.get("release") === "second",
  );
  await page.locator("#finish").click();
  await navigated;
  await page.waitForFunction(
    () => window.current === "second" && document.querySelector("img").complete,
  );
  assert.equal(saveHooks.length, 1);
  assert.equal(new URL(page.url()).searchParams.get("qa"), "1");
  assert.equal(new URL(page.url()).hash, "#round");
  assert.equal(await page.locator("#update-notice").isVisible(), false);
  const image = await page.evaluate(() => document.querySelector("img").src);
  assert.ok(image.includes(versions.second.map["assets/picture.svg"]));
  await page.screenshot({ path: path.join(work, "updated-browser.png") });
  // Force the browser to receive cached first-version HTML after old scripts were removed.
  missingOld = true;
  await page.route(
    (url) => url.pathname === "/" && !url.searchParams.has("release"),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        body: fs.readFileSync(
          path.join(versions.first.root, "index.html"),
          "utf8",
        ),
      }),
  );
  await page.goto(base + "/?qa=1#round");
  await page.waitForSelector("#update-notice:not([hidden])");
  assert.equal(await page.evaluate(() => typeof window.current), "undefined");
  const bootNavigated = page.waitForURL(
    (url) => url.searchParams.get("release") === "second",
  );
  await page.locator("#update-reload").click();
  await bootNavigated;
  await page.waitForFunction(() => window.current === "second");
  assert.deepEqual(errors, []);
  const result = {
    passed: true,
    corruptPublishDidNotPrompt: true,
    cachedOldPageUpdated: true,
    waitedForRoundEnd: true,
    saveHookCalls: saveHooks.length,
    staleHtmlMissingScriptRecovered: true,
    cacheControl:
      "immutable for old HTML and resources; no-store release descriptor",
    requests,
    pageErrors: errors,
    descriptors: Object.fromEntries(
      Object.entries(versions).map(([key, item]) => [key, item.descriptor]),
    ),
    scope:
      "Two minimal versions in desktop Chrome with warm HTTP cache; not platform WebView certification",
  };
  fs.writeFileSync(
    path.join(work, "browser-verification.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(
    JSON.stringify({
      passed: true,
      waitedForRoundEnd: true,
      staleHtmlMissingScriptRecovered: true,
      saveHookCalls: saveHooks.length,
    }),
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
