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

test("same drawing-buffer dimensions preserve pixels/state; rounded logical changes and one-axis changes still propagate", () => {
  let w = 0,
    h = 0,
    writes = 0;
  const canvas = {
    get width() {
      return w;
    },
    set width(v) {
      w = v;
      writes++;
    },
    get height() {
      return h;
    },
    set height(v) {
      h = v;
      writes++;
    },
    getContext: () => ({}),
  };
  const renderer = new CanvasSprites(canvas);
  assert.equal(renderer.resize({ width: 80.5, height: 80.5, dpr: 1.5 }), true);
  assert.equal(writes, 2);
  assert.equal(renderer.resize({ width: 80.6, height: 80.6, dpr: 1.5 }), false);
  assert.equal(writes, 2);
  assert.equal(renderer.width, 80.6);
  renderer.resize({ width: 90, height: 80.6, dpr: 1.5 });
  assert.equal(writes, 3);
  assert.throws(() => resizeCanvasBuffer(canvas, { width: 0, height: 10 }));
  let viewports = 0;
  const glRenderer = Object.assign(Object.create(WebGLSprites.prototype), {
    canvas,
    gl: {
      viewport() {
        viewports++;
      },
    },
    flush() {},
  });
  assert.equal(glRenderer.resize({ width: 90, height: 80.6, dpr: 1.5 }), false);
  assert.equal(viewports, 0);
  assert.equal(glRenderer.resize({ width: 90, height: 90, dpr: 1.5 }), true);
  assert.equal(viewports, 1);
});

test("cooperative steps yield real tasks, pause while hidden, cancel queued work and run iterator cleanup", async () => {
  const order = [];
  function* steps() {
    try {
      for (let i = 0; i < 4; i++) {
        order.push(i);
        yield;
      }
    } finally {
      order.push("cleanup");
    }
  }
  const work = runCooperativeSteps(steps(), { maxSteps: 1 });
  setTimeout(() => order.push("input"), 0);
  await work;
  assert.ok(
    order.indexOf("input") > order.indexOf(0) &&
      order.indexOf("input") < order.indexOf(1),
  );
  assert.equal(order.at(-1), "cleanup");
  const document = new EventTarget();
  document.hidden = true;
  const controller = new AbortController();
  let called = 0;
  const pending = runCooperativeSteps(
    (function* () {
      try {
        called++;
        yield;
      } finally {
        called++;
      }
    })(),
    { document, signal: controller.signal, maxSteps: 1 },
  );
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(called, 0);
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  await new Promise((r) => setTimeout(r, 1));
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(called, 2);
  await assert.rejects(
    runCooperativeSteps(
      (function* () {
        throw Error("step failed");
      })(),
    ),
    /step failed/,
  );
});

test("bitmap promotion stays drawable; cancellation closes late results and unsupported/failed snapshots retain the canvas", async () => {
  let complete,
    closed = 0;
  const canvas = { width: 10, height: 20 },
    image = {
      close() {
        closed++;
      },
    };
  const createBitmap = () =>
    new Promise((resolve) => {
      complete = resolve;
    });
  const pose = createRasterImage(canvas, { createBitmap });
  assert.equal(pose.image, canvas);
  await Promise.resolve();
  complete(image);
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(pose.native, true);
  assert.equal(canvas.width, 1);
  pose.dispose();
  assert.equal(closed, 1);
  pose.dispose();
  assert.equal(closed, 1);
  const late = createRasterImage(canvas, { createBitmap });
  await Promise.resolve();
  late.dispose();
  complete(image);
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(closed, 2);
  assert.equal(late.native, false);
  canvas.width = 10;
  canvas.height = 20;
  const failed = createRasterImage(canvas, {
    createBitmap: () => Promise.reject(Error("snapshot failed")),
  });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(failed.image, canvas);
  assert.equal(canvas.width, 10);
  failed.dispose();
  const fallback = createRasterImage(canvas, { createBitmap: null });
  assert.equal(fallback.pending, false);
  assert.equal(fallback.native, false);
});
