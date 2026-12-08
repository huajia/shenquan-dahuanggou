import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runCooperativeSteps } from "../src/cooperative-steps.mjs";
import { createRasterImage } from "../src/raster-image.mjs";
import { CanvasSprites, WebGLSprites } from "../src/render-surface.mjs";
import { resizeCanvasBuffer } from "../src/canvas-compat.mjs";
import { playwright } from "../tools/qa/dependencies.mjs";
const engine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("real raster pixels survive promotion and repeated resize, while meadow preparation completes in bounded steps and disposes", async () => {
  const temp = path.join(engine, "work/startup-optimization-tests");
  fs.mkdirSync(temp, { recursive: true });
  process.env.TEMP = temp;
  process.env.TMP = temp;
  process.env.TMPDIR = temp;
  const server = http.createServer((req, res) => {
    const name = new URL(req.url, "http://local").pathname;
    if (/^\/src\/[a-z0-9-]+\.mjs$/.test(name)) {
      res.setHeader("content-type", "text/javascript");
      res.end(fs.readFileSync(path.join(engine, name)));
    } else res.end("<!doctype html><html><body></body></html>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  let browser;
  try {
    browser = await playwright().chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto("http://127.0.0.1:" + server.address().port);
    const result = await page.evaluate(async () => {
      const { createRasterImage } = await import("/src/raster-image.mjs"),
        { CanvasSprites } = await import("/src/render-surface.mjs"),
        { MeadowField } = await import("/src/meadow-field.mjs"),
        { DepthStage } = await import("/src/depth-stage.mjs");
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 16;
      const c = canvas.getContext("2d");
      c.fillStyle = "rgba(255,0,0,.5)";
      c.fillRect(0, 0, 16, 16);
      const pose = createRasterImage(canvas);
      for (let i = 0; i < 100 && !pose.native; i++)
        await new Promise((r) => setTimeout(r, 10));
      const out = document.createElement("canvas");
      out.width = out.height = 16;
      const ctx = out.getContext("2d");
      ctx.drawImage(pose.image, 0, 0);
      const pixel = [...ctx.getImageData(0, 0, 1, 1).data];
      const r = new CanvasSprites(out);
      r.resize({ width: 16, height: 16, dpr: 1 });
      const preserved = [...ctx.getImageData(0, 0, 1, 1).data];
      const fieldCanvas = document.createElement("canvas");
      fieldCanvas.style.cssText = "width:390px;height:640px";
      document.body.append(fieldCanvas);
      const stage = new DepthStage(fieldCanvas);
      stage.resize();
      stage.begin();
      const meadow = new MeadowField();
      meadow.submit(stage);
      const pending = [...meadow.poseCache.values()].every(
        (cache) => !cache.ready,
      );
      for (
        let i = 0;
        i < 300 &&
        ![...meadow.poseCache.values()].every((cache) => cache.ready);
        i++
      )
        await new Promise((r) => setTimeout(r, 10));
      const ready = [...meadow.poseCache.values()].every(
        (cache) => cache.ready && cache.frames.length === 8,
      );
      stage.begin();
      const stats = meadow.submit(stage);
      stage.flush();
      const held = [...meadow.poseCache.values()];
      meadow.dispose();
      pose.dispose();
      return {
        pixel,
        preserved,
        pending,
        ready,
        stats,
        disposed: held.every(
          (cache) =>
            cache.controller.signal.aborted &&
            cache.frames.every((frame) => frame.disposed),
        ),
      };
    });
    assert.deepEqual(result.pixel, [255, 0, 0, 128]);
    assert.deepEqual(result.preserved, result.pixel);
    assert.equal(result.pending, true);
    assert.equal(result.ready, true);
    assert.equal(result.disposed, true);
    assert.equal(result.stats.cachedPoses, 8);
    fs.writeFileSync(
      path.join(temp, "pixels-and-meadow.json"),
      JSON.stringify(result, null, 2),
    );
  } finally {
    await browser?.close();
    await new Promise((r) => server.close(r));
  }
});
