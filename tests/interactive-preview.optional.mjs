const testBrowser = process.env.QA_TEST_BROWSER_CHANNEL
  ? { channel: process.env.QA_TEST_BROWSER_CHANNEL }
  : {};
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  createPreviewServer,
  inspectPreviewPackage,
  previewOptions,
} from "../tools/preview.mjs";
import { playwright } from "../tools/qa/dependencies.mjs";
import {
  previewDevices,
  qaPreviewViewports,
} from "../tools/preview-ui/devices.mjs";
import { browserQuality } from "../tools/qa/browser.mjs";
test("common iPhone/iPad sizes and QA orientation expansion use one device catalogue", () => {
  assert.ok(
    previewDevices.some(
      (device) => device.group === "iPhone" && device.width === 390,
    ),
  );
  assert.ok(
    previewDevices.some(
      (device) => device.group === "iPad" && device.width === 820,
    ),
  );
  assert.equal(
    new Set(previewDevices.map((device) => device.id)).size,
    previewDevices.length,
  );
  assert.deepEqual(qaPreviewViewports(), [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 820, height: 1180 },
    { width: 1180, height: 820 },
  ]);
  assert.deepEqual(
    qaPreviewViewports([
      { width: 844, height: 390 },
      { width: 390, height: 844 },
    ]),
    [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
    ],
  );
  assert.throws(() => qaPreviewViewports([]));
});
function fixture() {
  const root = fs.mkdtempSync(path.resolve("work/interactive-preview-")),
    runtime = path.join(root, "runtime");
  fs.mkdirSync(runtime);
  fs.writeFileSync(path.join(root, "package.json"), '{"version":"1.0.0"}');
  fs.writeFileSync(path.join(root, "noop.mjs"), "");
  fs.writeFileSync(
    path.join(root, "workflow.json"),
    JSON.stringify({
      schemaVersion: 1,
      root: ".",
      runtime: "runtime",
      reports: "reports",
      delivery: "delivery",
      versionFile: "package.json",
      build: { script: "noop.mjs", args: [] },
      pack: { script: "noop.mjs", args: [] },
      testArgs: ["--test"],
    }),
  );
  fs.writeFileSync(
    path.join(runtime, "index.html"),
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>预览夹具</title><style>html,body{margin:0;height:100%;overflow:hidden;background:#e3efd9}button{position:fixed;bottom:15px;left:15px;width:120px;height:45px}</style></head><body><h1>开始预览</h1><button onclick="this.textContent=\'点过了\'">点击我</button></body></html>',
  );
  return { root, runtime, workflow: path.join(root, "workflow.json") };
}
test("interactive preview reads live files, supports byte ranges and keeps instrumentation out of source", async () => {
  const f = fixture(),
    server = createPreviewServer({ projects: [f.workflow], port: 0 }),
    original = fs.readFileSync(path.join(f.runtime, "index.html"), "utf8");
  try {
    fs.writeFileSync(path.join(f.runtime, "voice.mp4"), "0123456789");
    const base = await server.start();
    const config = await fetch(base + "api/config").then((r) => r.json());
    assert.equal(config.apps[0].title, "预览夹具");
    const html = await fetch(base + "app/0/index.html").then((r) => r.text());
    assert.match(html, /enginePreview/);
    assert.equal(
      fs.readFileSync(path.join(f.runtime, "index.html"), "utf8"),
      original,
    );
    fs.writeFileSync(path.join(f.runtime, "data.txt"), "new-content");
    assert.equal(
      await fetch(base + "app/0/data.txt").then((r) => r.text()),
      "new-content",
    );
    const range = await fetch(base + "app/0/voice.mp4", {
      headers: { Range: "bytes=3-5" },
    });
    assert.equal(range.status, 206);
    assert.equal(await range.text(), "345");
    assert.equal(
      (
        await fetch(base + "app/0/voice.mp4", {
          headers: { Range: "bytes=20-" },
        })
      ).status,
      416,
    );
    assert.equal(
      (await fetch(base + "host?mode=creator-preview")).headers.get(
        "permissions-policy",
      ),
      "fullscreen=()",
    );
    assert.equal(
      (await fetch(base + "app/0/%2e%2e%5cpackage.json")).status,
      403,
    );
    assert.equal((await fetch(base + "unknown")).status, 404);
    const bytes = inspectPreviewPackage(f.runtime);
    assert.equal(bytes.fileCount, 3);
    assert.equal(bytes.maxUnpackedBytes, 50_000_000);
    assert.equal(bytes.zipBytes, null);
    fs.writeFileSync(path.join(f.runtime, "bulk.txt"), "");
    fs.truncateSync(
      path.join(f.runtime, "bulk.txt"),
      50_000_000 - bytes.unpackedBytes,
    );
    assert.equal(
      inspectPreviewPackage(f.runtime).issues.some(
        (hit) => hit.code === "UNPACKED_SIZE_LIMIT",
      ),
      false,
    );
    fs.truncateSync(
      path.join(f.runtime, "bulk.txt"),
      50_000_001 - bytes.unpackedBytes,
    );
    assert.ok(
      inspectPreviewPackage(f.runtime).issues.some(
        (hit) => hit.code === "UNPACKED_SIZE_LIMIT",
      ),
    );
    assert.throws(() => previewOptions([]));
    assert.throws(() =>
      previewOptions(["--project", f.workflow, "--port", "bad"]),
    );
    assert.equal(
      previewOptions(["--project", f.workflow, "--dry-run"]).dryRun,
      true,
    );
  } finally {
    await server.close();
    assert.equal(
      path.dirname(fs.realpathSync(f.root)),
      fs.realpathSync("work"),
    );
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});
test("preview toolbar switches hosts and dimensions, clicks the real application and shows runtime errors", async () => {
  const f = fixture(),
    server = createPreviewServer({ projects: [f.workflow], port: 0 });
  let browser;
  try {
    const base = await server.start();
    browser = await playwright().chromium.launch({
      headless: true,
      ...testBrowser,
    });
    const page = await browser.newPage({
      viewport: { width: 1280, height: 1000 },
    });
    await page.goto(base + "?mode=official-preview");
    await page.waitForFunction(() =>
      document
        .querySelector("#status")
        .textContent.includes("官方预览组件已载入"),
    );
    assert.equal(await page.locator("#dimensions").textContent(), "300 × 586");
    const work = () =>
      page
        .frameLocator("#preview")
        .frameLocator("iframe.app-preview-phone__iframe");
    await work().getByRole("button", { name: "点击我" }).click();
    assert.equal(await work().getByRole("button").textContent(), "点过了");
    await page
      .getByRole("button", { name: "官方组件 · 设备适配", exact: true })
      .click();
    await page.waitForFunction(() =>
      document.querySelector("#status").textContent.includes("390 × 780"),
    );
    assert.equal(
      await work()
        .locator("html")
        .evaluate((e) => e.clientHeight),
      780,
    );
    await page.getByRole("button", { name: "▭ 横屏", exact: true }).click();
    await page.waitForFunction(() =>
      document.querySelector("#status").textContent.includes("844 × 326"),
    );
    assert.equal(
      await work()
        .locator("html")
        .evaluate((e) => e.clientWidth),
      844,
    );
    await page.getByRole("button", { name: "直接打开", exact: true }).click();
    await page.waitForFunction(() =>
      document.querySelector("#status").textContent.includes("844 × 390"),
    );
    assert.equal(
      await page
        .frameLocator("#preview")
        .locator("html")
        .evaluate((e) => e.clientHeight),
      390,
    );
    await page.locator("#size").selectOption("820x1180");
    await page.waitForFunction(() =>
      document.querySelector("#status").textContent.includes("1180 × 820"),
    );
    await page.getByRole("button", { name: "▯ 竖屏", exact: true }).click();
    await page.waitForFunction(() =>
      document.querySelector("#status").textContent.includes("820 × 1180"),
    );
    await page.reload();
    await page.waitForFunction(() =>
      document.querySelector("#status").textContent.includes("820 × 1180"),
    );
    await page.setViewportSize({ width: 445, height: 720 });
    await page.getByRole("button", { name: "收起设置", exact: true }).click();
    assert.equal(await page.locator("aside").isVisible(), false);
    await page.getByRole("button", { name: "预览设置", exact: true }).click();
    assert.equal(await page.locator("aside").isVisible(), true);
    fs.writeFileSync(
      path.join(f.runtime, "index.html"),
      '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><script>throw Error("deliberate preview error")</script></body></html>',
    );
    await page.getByRole("button", { name: "刷新应用", exact: false }).click();
    await page.waitForFunction(
      () => Number(document.querySelector("#error-count").textContent) > 0,
    );
    await page.getByRole("button", { name: /运行记录/ }).click();
    assert.match(
      await page.locator("#error-list").textContent(),
      /deliberate preview error/,
    );
  } finally {
    if (browser) await browser.close();
    await server.close();
    assert.equal(
      path.dirname(fs.realpathSync(f.root)),
      fs.realpathSync("work"),
    );
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});
test("automatic QA opens the same preview page and controls application frames across phone/tablet orientations", async () => {
  const f = fixture();
  try {
    const adapter = path.join(f.root, "qa.mjs");
    fs.writeFileSync(
      adapter,
      `export const query='?qa=1';export async function ready(page,{markStartup}){await page.getByRole('button',{name:'点击我'}).waitFor();await markStartup('first-playable')}export async function profile(page){await page.getByRole('button',{name:'点击我'}).click()}export const snapshot=page=>page.evaluate(()=>({width:innerWidth,height:innerHeight,query:location.search,clicked:document.querySelector('button').textContent==='点过了'}));export const scenarios=[{name:'stay inside preview',async run({page,base,checkpoint}){await page.goto(base+'?qa=2');await page.getByRole('button',{name:'点击我'}).click();await checkpoint('navigated')}}];`,
    );
    const report = await browserQuality({
      browser: testBrowser,
      runtime: f.runtime,
      reportDir: path.join(f.root, "qa-report"),
      adapter,
      viewports: [
        { width: 844, height: 390 },
        { width: 820, height: 1180 },
      ],
      hostContainers: [
        "direct",
        "iqiyi-share",
        "creator-preview",
        {
          profile: "iqiyi-share",
          id: "bars-stress",
          topBarPx: 88,
          bottomBarPx: 34,
        },
      ],
      previewPage: true,
      trace: false,
    });
    assert.equal(report.runs.length, 8);
    assert.equal(report.previewPageUsed, true);
    assert.equal(report.runtimeStable, true);
    for (const run of report.runs) {
      assert.equal(run.previewPageUsed, true);
      assert.match(run.previewPageUrl, /mode=/);
      assert.deepEqual(
        run.findings.filter((hit) => hit.severity === "error"),
        [],
        JSON.stringify(run.findings),
      );
      assert.equal(run.checkpoints[0].project.query, "?qa=1");
      assert.equal(run.checkpoints[1].project.query, "?qa=2");
      assert.ok(
        run.checkpoints.every((checkpoint) => checkpoint.project.clicked),
      );
      assert.ok(run.startup.milestones["first-playable"] !== null);
      assert.ok(run.checkpoints[0].applicationScreenshot.endsWith("-app.png"));
    }
    const stress = report.runs.find(
      (run) => run.hostContainer.id === "bars-stress",
    );
    assert.deepEqual(stress.applicationViewport, { width: 844, height: 268 });
    const changedAdapter = path.join(f.root, "changed-adapter.mjs");
    fs.writeFileSync(
      changedAdapter,
      `import fs from 'node:fs';export async function ready(page){await page.getByRole('button').waitFor()}export const scenarios=[{name:'change during QA',async run(){fs.writeFileSync(${JSON.stringify(path.join(f.runtime, "changed.txt"))},'changed')}}];`,
    );
    const changed = await browserQuality({
      browser: testBrowser,
      runtime: f.runtime,
      reportDir: path.join(f.root, "changed-report"),
      adapter: changedAdapter,
      viewports: [{ width: 390, height: 844 }],
      hostContainers: ["direct"],
      previewPage: true,
      trace: false,
    });
    assert.equal(changed.runtimeStable, false);
    assert.ok(
      changed.runs[0].findings.some((hit) => hit.code === "QA_RUNTIME_CHANGED"),
    );
  } finally {
    assert.equal(
      path.dirname(fs.realpathSync(f.root)),
      fs.realpathSync("work"),
    );
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});
