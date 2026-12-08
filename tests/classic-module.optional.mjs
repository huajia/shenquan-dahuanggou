import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createClassicModule,
  publishClassicModule,
} from "../src/classic-module.mjs";
import { compactRuntime } from "../tools/modern-build.mjs";
import { nestedServer } from "../tools/qa/browser.mjs";
import { playwright } from "../tools/qa/dependencies.mjs";
const engine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
  require = createRequire(import.meta.url);
function harness(append) {
  const scripts = [],
    document = {
      createElement() {
        const script = {
          remove() {
            this.removed = true;
          },
        };
        scripts.push(script);
        return script;
      },
      head: { append },
    };
  return { document, scripts };
}

test("a minified independent classic feature loads only on demand in nested deployment and its real operation works after transient failure", async () => {
  const root = fs.mkdtempSync(path.join(engine, "work/classic-module-")),
    runtime = path.join(root, "runtime"),
    temp = path.join(root, "temp");
  fs.mkdirSync(runtime);
  fs.mkdirSync(temp);
  process.env.TEMP = temp;
  process.env.TMP = temp;
  process.env.TMPDIR = temp;
  fs.writeFileSync(
    path.join(root, "entry.mjs"),
    `import {publishClassicModule} from ${JSON.stringify(pathToFileURL(path.join(engine, "src/classic-module.mjs")).href)};publishClassicModule({double:value=>value*2});`,
  );
  const packed = await compactRuntime({
    esbuild: require("esbuild"),
    terser: require("terser"),
    root,
    entryPoint: "entry.mjs",
    targets: ["chrome110"],
    profile: { textProtection: false },
  });
  fs.writeFileSync(path.join(runtime, "feature.js"), packed.code);
  fs.writeFileSync(
    path.join(root, "app.mjs"),
    `import {createClassicModule} from ${JSON.stringify(pathToFileURL(path.join(engine, "src/classic-module.mjs")).href)};const feature=createClassicModule({url:'./feature.js',retryDelays:[0]});document.querySelector('button').onclick=async()=>{document.querySelector('output').textContent=String((await feature.load()).double(21));};`,
  );
  const app = await compactRuntime({
    esbuild: require("esbuild"),
    terser: require("terser"),
    root,
    entryPoint: "app.mjs",
    targets: ["chrome110"],
    profile: { textProtection: false },
  });
  fs.writeFileSync(path.join(runtime, "app.js"), app.code);
  fs.writeFileSync(
    path.join(runtime, "index.html"),
    '<button>Open editor</button><output></output><script defer src="app.js"></script>',
  );
  const served = nestedServer(runtime),
    base = await served.start();
  let browser;
  try {
    browser = await playwright().chromium.launch({ headless: true });
    const page = await browser.newPage();
    let requests = 0;
    await page.route("**/feature.js", (route) => {
      requests++;
      return requests === 1
        ? route.fulfill({ status: 503, body: "temporary" })
        : route.continue();
    });
    await page.goto(base);
    assert.equal(requests, 0);
    await page.locator("button").click();
    await page.waitForFunction(
      () => document.querySelector("output").textContent === "42",
    );
    assert.equal(requests, 2);
    await page.locator("button").click();
    await page.waitForFunction(
      () => document.querySelector("output").textContent === "42",
    );
    assert.equal(requests, 2);
  } finally {
    await browser?.close();
    await served.close();
    assert.equal(
      path.dirname(fs.realpathSync(root)),
      fs.realpathSync(path.join(engine, "work")),
    );
    fs.rmSync(root, { recursive: true, force: true });
  }
});
