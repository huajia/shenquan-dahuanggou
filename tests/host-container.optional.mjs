const testBrowser = process.env.QA_TEST_BROWSER_CHANNEL
  ? { channel: process.env.QA_TEST_BROWSER_CHANNEL }
  : {};
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  resolveHostContainers,
  hostGeometry,
  hostShellHtml,
} from "../tools/qa/host-container.mjs";
import { browserQuality } from "../tools/qa/browser.mjs";
test("host profiles preserve measured preview dimensions and distinguish assumptions", () => {
  const [share, creator] = resolveHostContainers([
    "iqiyi-share",
    "creator-preview",
  ]);
  assert.deepEqual(
    hostGeometry(share, { width: 390, height: 844 }).application,
    { width: 390, height: 786 },
  );
  const geometry = hostGeometry(creator, { width: 390, height: 844 });
  assert.deepEqual(geometry.application, { width: 300, height: 586 });
  assert.equal(geometry.frame.y, 64);
  assert.equal(geometry.frame.x, 45);
  assert.equal(geometry.topBarPx + geometry.application.height, 650);
  assert.match(
    hostShellHtml(creator, geometry, '/a?x="<&'),
    /allow-scripts allow-same-origin allow-popups allow-forms/,
  );
  assert.match(hostShellHtml(creator, geometry, '/a?x="<&'), /&quot;&lt;&amp;/);
  for (const value of [
    [],
    ["unknown"],
    ["direct", "direct"],
    [{ profile: "creator-preview", topBarPx: -1 }],
  ])
    assert.throws(() => resolveHostContainers(value));
  assert.throws(
    () => hostGeometry(creator, { width: 300, height: 100 }),
    /insufficient/,
  );
});
test("real iframe QA shrinks viewport, denies fullscreen, preserves clicks and reloads without escaping shell", async () => {
  const root = fs.mkdtempSync(path.resolve("work/host-test-")),
    runtime = path.join(root, "runtime"),
    reportDir = path.join(root, "reports");
  fs.mkdirSync(runtime);
  fs.writeFileSync(
    path.join(runtime, "index.html"),
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>受限容器夹具</title><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#274c50;color:white}button{position:fixed;bottom:12px;left:12px;width:110px;height:48px;font-size:16px}</style><main><h1>容器检查</h1><button>点按</button></main><script>document.querySelector('button').onclick=()=>{window.clicked=true};</script></html>`,
  );
  const adapter = path.join(root, "adapter.mjs");
  fs.writeFileSync(
    adapter,
    `import assert from 'node:assert/strict';export async function ready(page,{markStartup}){await page.locator('button').waitFor();await markStartup('first-playable');}export async function profile(page){await page.locator('button').click();await page.waitForFunction(()=>window.clicked);}export const snapshot=page=>page.evaluate(()=>({width:innerWidth,height:innerHeight,screenHeight:screen.height,embedded:top!==self,fullscreen:document.fullscreenEnabled,clicked:window.clicked}));export const scenarios=[{name:'reload in frame',async run({page,base,checkpoint,viewport}){await page.goto(base);assert.equal(await page.evaluate(()=>innerHeight),viewport.height);await page.locator('button').click();await page.waitForFunction(()=>window.clicked);await checkpoint('reloaded');}}];`,
  );
  try {
    const report = await browserQuality({
      browser: testBrowser,
      runtime,
      reportDir,
      adapter,
      viewports: [{ width: 390, height: 844 }],
      hostContainers: ["direct", "iqiyi-share", "creator-preview"],
      trace: false,
    });
    assert.equal(report.runs.length, 3);
    for (const run of report.runs) {
      assert.deepEqual(
        run.findings.filter((f) => f.severity === "error"),
        [],
        JSON.stringify(run.findings),
      );
      assert.equal(run.nativeClientVerified, false);
      assert.equal(run.checkpoints.length, 2);
      assert.ok(run.startup.milestones["first-playable"] !== null);
      assert.ok(run.checkpoints[0].project.clicked);
      assert.equal(
        run.environment.viewport.height,
        run.hostContainer.geometry.application.height,
      );
      assert.equal(run.environment.screen.height, 844);
      for (const checkpoint of run.checkpoints) {
        assert.ok(fs.existsSync(path.join(reportDir, checkpoint.screenshot)));
        assert.ok(
          fs.existsSync(path.join(reportDir, checkpoint.applicationScreenshot)),
        );
      }
    }
    const creator = report.runs[2];
    assert.deepEqual(creator.applicationViewport, { width: 300, height: 586 });
    assert.equal(creator.environment.fullscreenEnabled, false);
    assert.equal(creator.environment.embedded, true);
    assert.equal(report.runs[0].environment.embedded, false);
    fs.writeFileSync(
      path.join(root, "bad.mjs"),
      `export async function ready(){throw Error('expected startup failure')}`,
    );
    const failed = await browserQuality({
      browser: testBrowser,
      runtime,
      adapter: path.join(root, "bad.mjs"),
      reportDir: path.join(root, "failed"),
      viewports: [{ width: 390, height: 844 }],
      hostContainers: ["creator-preview"],
      trace: false,
    });
    assert.equal(failed.runs[0].hostContainer.id, "creator-preview");
    assert.ok(
      failed.runs[0].findings.some((f) => f.code === "BROWSER_RUN_FAILED"),
    );
    assert.equal(failed.runs[0].startup.adapterReadyMs, null);
  } finally {
    const work = fs.realpathSync("work");
    assert.equal(path.dirname(fs.realpathSync(root)), work);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
