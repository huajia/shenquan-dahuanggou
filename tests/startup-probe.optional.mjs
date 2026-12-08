import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { instrumentStartup } from "../tools/qa/startup-probe.mjs";
import { browserQuality, nestedServer } from "../tools/qa/browser.mjs";
import { playwright } from "../tools/qa/dependencies.mjs";

function sandbox({ supported = true } = {}) {
  let time = 5,
    disconnected = 0,
    listener;
  const pending = [];
  const window = {
    addEventListener(name, fn) {
      listener = fn;
    },
    removeEventListener() {
      listener = null;
    },
  };
  window.top = window;
  const context = vm.createContext({
    window,
    location: { origin: "http://local" },
    performance: {
      now: () => time,
      getEntriesByType: (type) =>
        type === "paint"
          ? [{ name: "first-contentful-paint", startTime: 0 }]
          : [],
    },
    PerformanceObserver: class {
      static supportedEntryTypes = supported ? ["longtask"] : [];
      observe() {}
      disconnect() {
        disconnected++;
      }
      takeRecords() {
        return pending.splice(0);
      }
    },
  });
  vm.runInContext("(" + instrumentStartup.toString() + ")()", context);
  return {
    window,
    pending,
    setTime: (t) => {
      time = t;
    },
    disconnected: () => disconnected,
    listener: () => listener,
  };
}

const work = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../work",
);

test("browser QA separates static content, business readiness, explicit playability and failed startup", async () => {
  const root = fs.mkdtempSync(path.join(work, "startup-probe-")),
    runtime = path.join(root, "runtime"),
    temp = path.join(root, "temp");
  fs.mkdirSync(runtime);
  fs.mkdirSync(temp);
  process.env.TEMP = temp;
  process.env.TMP = temp;
  process.env.TMPDIR = temp;
  fs.writeFileSync(
    path.join(runtime, "index.html"),
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>启动检查</title><h1>拼图练习</h1><p>移动拼块，完成第一张图。</p><button disabled>移动</button><script defer src="app.js"></script></html>',
  );
  fs.writeFileSync(
    path.join(runtime, "app.js"),
    `setTimeout(()=>{window.coreReady=true;setTimeout(()=>{document.querySelector('button').disabled=false;document.querySelector('button').onclick=()=>{window.acted=true;};},150);},150);`,
  );
  const adapter = path.join(root, "adapter.mjs");
  fs.writeFileSync(
    adapter,
    `export async function ready(page,{markStartup}){
    await page.waitForFunction(()=>window.coreReady);await markStartup('core-ready');
    await page.waitForFunction(()=>!document.querySelector('button').disabled);await markStartup('first-playable');
  }
  export async function profile(page){await page.locator('button').click();await page.waitForFunction(()=>window.acted);}`,
  );
  let browser, served;
  try {
    // Disable the actual external entry: static content remains readable, no fake readiness.
    served = nestedServer(runtime);
    const base = await served.start();
    browser = await playwright().chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.addInitScript(instrumentStartup);
    await page.route("**/app.js", (route) => route.abort());
    await page.goto(base);
    assert.equal(await page.locator("h1").isVisible(), true);
    assert.equal(await page.locator("button").isDisabled(), true);
    const blocked = await page.evaluate(() => window.__qaFinishStartup(false));
    assert.equal(blocked.milestones["first-playable"], null);
    assert.equal(blocked.adapterReadyMs, null);
    await browser.close();
    browser = null;
    await served.close();
    served = null;
    const report = await browserQuality({
      browser: {},
      runtime,
      adapter,
      reportDir: path.join(root, "report"),
      viewports: [{ width: 390, height: 844 }],
      trace: false,
    });
    const run = report.runs[0],
      startup = run.startup;
    assert.ok(
      !run.findings.some((f) => f.severity === "error"),
      JSON.stringify(run.findings),
    );
    assert.ok(startup.paint.firstContentfulPaintMs > 0);
    assert.ok(
      startup.milestones["first-playable"] > startup.milestones["core-ready"],
    );
    assert.ok(startup.adapterReadyMs >= startup.milestones["first-playable"]);
    assert.ok(startup.observedUntilMs <= run.checkpoints[0].performance.time);
    assert.ok(startup.resources.some((row) => row.url.endsWith("/app.js")));
    assert.equal(startup.milestones["entry-executed"], null);
    assert.equal(run.nativeClientVerified, false);
    fs.writeFileSync(
      path.join(root, "failed.mjs"),
      `export async function ready(){throw Error('deliberate startup failure');}`,
    );
    const failed = await browserQuality({
      browser: {},
      runtime,
      adapter: path.join(root, "failed.mjs"),
      reportDir: path.join(root, "failed-report"),
      viewports: [{ width: 390, height: 844 }],
      trace: false,
    });
    assert.equal(failed.runs[0].startup.adapterReadyMs, null);
    assert.equal(failed.runs[0].startup.milestones["first-playable"], null);
    assert.ok(
      failed.runs[0].findings.some((f) => f.code === "BROWSER_RUN_FAILED"),
    );
  } finally {
    if (browser) await browser.close();
    if (served) await served.close();
    assert.equal(path.dirname(fs.realpathSync(root)), fs.realpathSync(work));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
