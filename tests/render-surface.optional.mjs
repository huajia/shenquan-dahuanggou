import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { playwright } from "../tools/qa/dependencies.mjs";
import { createRenderSurface } from "../src/render-surface.mjs";
const localTemp = fileURLToPath(new URL("../work/.tmp/", import.meta.url));
fs.mkdirSync(localTemp, { recursive: true });
process.env.TEMP = localTemp;
process.env.TMP = localTemp;
test("renderer auto fallback uses a fresh canvas, records its reason and strict WebGL refuses silent substitution", () => {
  const old = {
      getContext() {
        return null;
      },
    },
    fresh = { getContext: (type) => (type === "2d" ? {} : null) };
  let calls = 0;
  const q = createRenderSurface({
    createCanvas: () => (++calls === 1 ? old : fresh),
  });
  assert.equal(q.canvas, fresh);
  assert.equal(q.backend, "canvas2d");
  assert.match(q.fallbackReason, /unavailable/);
  assert.throws(() =>
    createRenderSurface({ backend: "webgl", createCanvas: () => old }),
  );
  assert.throws(
    () => createRenderSurface({ createCanvas: () => old }),
    /fresh canvas/,
  );
});
test("actual WebGL pixels, offscreen culling, batching, texture reuse, disposal and context restoration", async () => {
  const engine = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
    ),
    allowed = new Map(
      ["render-surface.mjs", "canvas-compat.mjs"].map((n) => [
        "/src/" + n,
        path.join(engine, "src", n),
      ]),
    );
  const server = http.createServer((req, res) => {
    const p = allowed.get(req.url);
    res.setHeader("content-type", p ? "text/javascript" : "text/html");
    res.end(p ? fs.readFileSync(p) : "<html><body></body></html>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  let browser;
  try {
    browser = await playwright().chromium.launch({
      headless: true,
      args: ["--enable-unsafe-swiftshader"],
    });
    const page = await browser.newPage();
    await page.goto("http://127.0.0.1:" + server.address().port);
    const result = await page.evaluate(async () => {
      const { createRenderSurface } = await import("/src/render-surface.mjs");
      let lost = 0,
        restored = 0;
      const surface = createRenderSurface({
          onLost: () => lost++,
          onRestored: () => restored++,
        }),
        r = surface.renderer;
      document.body.append(surface.canvas);
      r.resize({ width: 80.5, height: 80.5, dpr: 1.5 });
      r.begin({ clear: [0, 0, 0, 1] });
      for (let i = 0; i < 3000; i++)
        r.sprite({ x: 5, y: 5, width: 20, height: 20, color: [1, 0, 0, 1] });
      for (let i = 0; i < 100; i++)
        r.sprite({ x: 100, y: 100, width: 4, height: 4 });
      const stats = r.end(),
        gl = r.gl,
        pixel = new Uint8Array(4);
      gl.readPixels(15, 100, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      r.begin();
      r.sprite({ x: 1, y: 1, width: 10, height: 10 });
      const reused = r.end();
      const extension = gl.getExtension("WEBGL_lose_context");
      let recovery = null;
      if (extension) {
        extension.loseContext();
        for (let i = 0; i < 30 && !lost; i++)
          await new Promise((r) => setTimeout(r, 10));
        extension.restoreContext();
        for (let i = 0; i < 80 && !restored; i++)
          await new Promise((r) => setTimeout(r, 10));
        r.begin();
        r.sprite({ x: 0, y: 0, width: 10, height: 10, color: [0, 1, 0, 1] });
        recovery = r.end();
      }
      r.begin();
      r.sprite({ x: 0, y: 0, width: 80, height: 80, color: [1, 0, 0, 0.5] });
      r.end();
      const alphaPixel = new Uint8Array(4);
      gl.readPixels(15, 100, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, alphaPixel);
      const before = r.snapshot();
      r.dispose();
      return {
        alphaPixel: [...alphaPixel],
        backend: surface.backend,
        stats,
        pixel: [...pixel],
        reused,
        lost,
        restored,
        recovery,
        before,
        after: r.snapshot(),
        context: gl.getParameter(gl.VERSION),
        renderer: gl.getParameter(gl.RENDERER),
      };
    });
    assert.equal(result.backend, "webgl");
    assert.ok(Math.abs(result.alphaPixel[0] - 128) <= 1);
    assert.ok(Math.abs(result.alphaPixel[3] - 128) <= 1);
    assert.deepEqual(result.pixel, [255, 0, 0, 255]);
    assert.equal(result.stats.drawCalls, 2);
    assert.equal(result.stats.vertexUploadBytes, 3000 * 4 * 32);
    assert.equal(result.stats.culled, 100);
    assert.equal(result.stats.uploads, 1);
    assert.equal(result.reused.uploads, 0);
    assert.equal(result.after.textureBytes, 0);
    assert.equal(result.after.closed, true);
    if (result.recovery) {
      assert.equal(result.lost, 1);
      assert.equal(result.restored, 1);
      assert.equal(result.recovery.drawCalls, 1);
      assert.equal(result.recovery.lost, false);
    }
    const out = path.join(engine, "work/render-backend");
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(
      path.join(out, "webgl-smoke.json"),
      JSON.stringify(
        {
          ...result,
          scope:
            "Desktop Chromium/SwiftShader correctness test; draw calls do not prove a mobile GPU speedup.",
        },
        null,
        2,
      ) + "\n",
    );
  } finally {
    await browser?.close();
    await new Promise((r) => server.close(r));
  }
});
