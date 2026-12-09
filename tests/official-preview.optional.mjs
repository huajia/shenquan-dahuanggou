import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createPreviewServer } from "../tools/preview.mjs";
import {
  readOfficialPreview,
  officialRuntimeDirectory,
} from "../tools/official-preview-runtime.mjs";
import { playwright } from "../tools/qa/dependencies.mjs";
import { browserQuality } from "../tools/qa/browser.mjs";

function fixture() {
  const root = fs.mkdtempSync(path.resolve("work/official-preview-test-")),
    runtime = path.join(root, "runtime");
  fs.mkdirSync(runtime);
  fs.writeFileSync(
    path.join(runtime, "index.html"),
    '<!doctype html><html lang="en"><meta charset="utf-8"><title>Preview</title><script src="app.js" defer></script><button id="start">Start</button></html>',
  );
  fs.writeFileSync(
    path.join(runtime, "app.js"),
    'document.querySelector("#start").onclick=function(){this.textContent="Played"};',
  );
  return { root, runtime };
}
const launch = process.env.QA_TEST_BROWSER_CHANNEL
  ? { channel: process.env.QA_TEST_BROWSER_CHANNEL }
  : {};
test("upstream preview component, validator, ZIP decoder and SW run locally without external requests", async () => {
  const f = fixture(),
    server = createPreviewServer({
      runtimes: [{ runtime: f.runtime }],
      port: 0,
    }),
    base = await server.start(),
    browser = await playwright().chromium.launch({ headless: true, ...launch });
  try {
    const context = await browser.newContext();
    const external = [],
      errors = [];
    await context.route("https://**/*", (route) => {
      external.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(base + "?mode=official-preview");
    const panel = page.frameLocator("#preview"),
      work = panel.frameLocator("iframe.app-preview-phone__iframe");
    await work.locator("#start").click();
    assert.equal(await work.locator("#start").textContent(), "Played");
    assert.match(
      await panel.locator("iframe").getAttribute("src"),
      /\/__zip_preview__\/zps_[^/]+\/index.html/,
    );
    assert.equal(
      await panel.locator("iframe").getAttribute("sandbox"),
      "allow-scripts allow-same-origin allow-popups allow-forms",
    );
    assert.deepEqual(
      await work
        .locator("html")
        .evaluate(() => ({ width: innerWidth, height: innerHeight })),
      { width: 300, height: 586 },
    );
    const manifest = readOfficialPreview();
    const worker = await fetch(base + "sw-zip-preview.js").then((r) =>
      r.arrayBuffer(),
    );
    assert.equal(
      crypto.createHash("sha256").update(Buffer.from(worker)).digest("hex"),
      manifest.sources.find((s) => s.url.endsWith("/sw-zip-preview.js")).sha256,
    );
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(f.runtime, "unexpected.mjs"), "");
    await page.reload();
    await panel.locator("#official-error").waitFor({ state: "visible" });
    assert.match(
      await panel.locator("#official-error").innerText(),
      /不符合平台规范/,
    );
    assert.equal(await panel.locator("iframe").count(), 0);
    fs.unlinkSync(path.join(f.runtime, "unexpected.mjs"));
    fs.unlinkSync(path.join(f.runtime, "app.js"));
    await page.reload();
    await panel.locator("#official-error").waitFor({ state: "visible" });
    assert.equal(await panel.locator("iframe").count(), 0);
    const limits = await panel.locator("body").evaluate(async () => {
      const { fromEntries } = await import("/official-runtime/entry.js");
      const outcomes = [];
      for (const entries of [
        Object.fromEntries(
          Array.from({ length: 501 }, (_, i) => [
            i + ".txt",
            new Uint8Array(1),
          ]),
        ),
        { "index.html": new Uint8Array(50 * 1024 * 1024 + 1) },
      ]) {
        try {
          await fromEntries(entries);
          outcomes.push("accepted");
        } catch (error) {
          outcomes.push(error.message);
        }
      }
      return outcomes;
    });
    assert.match(limits[0], /500/);
    assert.match(limits[1], /50MB/);
  } finally {
    await browser.close();
    await server.close();
  }
});
test("automatic QA enters upstream SW session for fixed and phone/tablet component dimensions", async () => {
  await assert.rejects(
    browserQuality({
      runtime: ".",
      reportDir: "work/unused",
      hostContainers: ["official-preview"],
      previewPage: false,
    }),
    /cannot substitute/,
  );
  const f = fixture(),
    adapter = path.join(f.root, "adapter.mjs");
  fs.writeFileSync(
    adapter,
    'export async function ready(page){await page.locator("#start").waitFor();}export const scenarios=[{name:"play",async run({page,checkpoint,base}){await page.locator("#start").click();if(await page.locator("#start").textContent()!=="Played")throw Error("No interaction");await checkpoint("played");await page.goto(base);await ready(page);}}];',
  );
  const result = await browserQuality({
    runtime: f.runtime,
    reportDir: path.join(f.root, "report"),
    adapter,
    viewports: [
      { width: 390, height: 844 },
      { width: 1180, height: 820 },
    ],
    hostContainers: ["official-preview", "official-device"],
    previewPage: true,
    browser: launch,
    trace: false,
  });
  assert.equal(result.runs.length, 4);
  for (const run of result.runs) {
    assert.equal(run.hostContainer.officialPreviewCodeUsed, true);
    assert.equal(run.hostContainer.simulation, false);
    assert.ok(
      run.officialPreview.sources.some((s) =>
        s.url.endsWith("/sw-zip-preview.js"),
      ),
    );
    assert.equal(run.officialPreview.localOnly, true);
    assert.deepEqual(
      run.findings.filter((f) => f.severity === "error"),
      [],
    );
    assert.deepEqual(run.network, []);
    assert.equal(run.checkpoints.length, 2);
  }
  assert.deepEqual(
    result.runs.map((r) => r.applicationViewport),
    [
      { width: 300, height: 586 },
      { width: 390, height: 780 },
      { width: 300, height: 586 },
      { width: 1180, height: 756 },
    ],
  );
});
