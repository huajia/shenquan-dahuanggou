import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { playwright } from "../tools/qa/dependencies.mjs";
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
test(
  "built island discovers a new resource version, refuses a failed save, then preserves its save while updating",
  { timeout: 180000 },
  async () => {
    const root = path.resolve("dist/island"),
      release = JSON.parse(
        fs.readFileSync(path.join(root, "release.json"), "utf8"),
      ),
      currentJS = fs.readFileSync(path.join(root, release.entry), "utf8"),
      currentHTML = fs.readFileSync(path.join(root, "index.html"), "utf8");
    const nextId = release.buildId + "-next",
      nextJS = currentJS.replaceAll(release.buildId, nextId),
      nextEntry = "assets/index-" + sha(nextJS).slice(0, 16) + ".js",
      nextHTML = currentHTML
        .replaceAll(release.buildId, nextId)
        .replaceAll(release.entry, nextEntry);
    assert.notEqual(nextJS, currentJS);
    const next = {
      ...release,
      buildId: nextId,
      entry: nextEntry,
      entryBytes: Buffer.byteLength(nextJS),
      entrySha256: sha(nextJS),
      resources: release.resources.map((item) =>
        item.file === release.entry
          ? {
              file: nextEntry,
              bytes: Buffer.byteLength(nextJS),
              sha256: sha(nextJS),
            }
          : item.file === "index.html"
            ? {
                file: "index.html",
                bytes: Buffer.byteLength(nextHTML),
                sha256: sha(nextHTML),
              }
            : item,
      ),
    };
    let deployed = false;
    const requests = [];
    const server = http.createServer((request, response) => {
      const url = new URL(request.url, "http://local");
      if (!url.pathname.startsWith("/nested/island/")) {
        response.writeHead(404);
        response.end();
        return;
      }
      const name = url.pathname.slice("/nested/island/".length) || "index.html";
      requests.push(name);
      response.setHeader(
        "Cache-Control",
        name === "release.json"
          ? "no-store"
          : "public,max-age=31536000,immutable",
      );
      const mime = {
        ".js": "text/javascript",
        ".css": "text/css",
        ".html": "text/html",
        ".json": "application/json",
        ".webp": "image/webp",
        ".png": "image/png",
        ".svg": "image/svg+xml",
        ".m4a": "audio/mp4",
      };
      response.setHeader(
        "Content-Type",
        mime[path.extname(name)] ?? "application/octet-stream",
      );
      if (name === "release.json") {
        response.end(JSON.stringify(deployed ? next : release));
        return;
      }
      if (deployed && name === nextEntry) {
        response.end(nextJS);
        return;
      }
      if (deployed && name === "index.html") {
        response.end(nextHTML);
        return;
      }
      const file = path.resolve(root, name);
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) {
        response.writeHead(404);
        response.end();
        return;
      }
      response.end(fs.readFileSync(file));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    let browser;
    try {
      browser = await playwright().chromium.launch({
        headless: true,
        ...(process.env.QA_BROWSER_CHANNEL
          ? { channel: process.env.QA_BROWSER_CHANNEL }
          : {}),
        args: ["--enable-unsafe-swiftshader"],
      });
      const page = await browser.newPage({
          viewport: { width: 900, height: 700 },
        }),
        errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(() => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (window.__refuseSave)
            throw Error("Injected storage write failure");
          return original.call(this, key, value);
        };
      });
      const base =
        "http://127.0.0.1:" + server.address().port + "/nested/island/";
      await page.goto(base + "?qa=1");
      await page
        .locator("#garden[data-ready=true]")
        .waitFor({ timeout: 45000 });
      assert.equal(await page.locator("#controls-intro").isVisible(), true);
      deployed = true;
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await page.waitForFunction(
        () => window.habitatPreview.read().release.status === "available",
      );
      assert.equal(await page.locator("#update-notice").isVisible(), false);
      await page.locator("#controls-start").click();
      await page.locator("#update-notice").waitFor({ state: "visible" });
      await page.mouse.move(600, 360);
      await page.mouse.wheel(0, -240);
      await page.waitForTimeout(150);
      const camera = await page.evaluate(
        () => window.habitatPreview.read().camera,
      );
      await page.evaluate(() => {
        window.__refuseSave = true;
      });
      await page.locator("#update-reload").click();
      await page.waitForFunction(() =>
        document
          .getElementById("update-copy")
          .textContent.includes("进度暂未保存"),
      );
      assert.equal(new URL(page.url()).searchParams.has("release"), false);
      assert.equal(
        await page.evaluate(() => window.habitatPreview.read().release.current),
        release.buildId,
      );
      await page.screenshot({
        path: path.resolve("work/island-update-save-failure.png"),
      });
      await page.evaluate(() => {
        window.__refuseSave = false;
      });
      const navigation = page.waitForURL(
        (url) => url.searchParams.get("release") === nextId,
      );
      await page.locator("#update-reload").click();
      await navigation;
      await page
        .locator("#garden[data-ready=true]")
        .waitFor({ timeout: 45000 });
      assert.equal(
        await page.evaluate(() => window.habitatPreview.read().release.current),
        nextId,
      );
      assert.equal(await page.locator("#update-notice").isVisible(), false);
      assert.equal(new URL(page.url()).searchParams.get("qa"), "1");
      const saved = await page.evaluate(() =>
        JSON.parse(localStorage.getItem("open-source-island-island-v1")),
      );
      assert.equal(saved.camera.zoom, camera.zoom);
      assert.ok(saved.model);
      assert.deepEqual(errors, []);
      assert.ok(requests.includes(nextEntry));
      fs.writeFileSync(
        "work/island-release-proof.json",
        JSON.stringify(
          {
            passed: true,
            current: release.buildId,
            next: nextId,
            resources: release.resources.length,
            saveFailureBlockedReload: true,
            savedCameraPreserved: true,
            newEntryRequested: true,
            pageErrors: errors,
            scope:
              "Actual minified island with generated successor metadata, warm cache and nested path; not a simulated gameplay win or native platform certification",
          },
          null,
          2,
        ) + "\n",
      );
    } finally {
      await browser?.close();
      await new Promise((resolve) => server.close(resolve));
    }
  },
);
