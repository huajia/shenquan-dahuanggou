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

test("startup marks are explicit, first observation wins, unknown and unavailable data are not fabricated", () => {
  const s = sandbox({ supported: false });
  s.window.__qaMarkStartup("core-ready");
  s.setTime(20);
  s.window.__qaMarkStartup("core-ready");
  assert.throws(() => s.window.__qaMarkStartup("made-up"));
  const result = s.window.__qaFinishStartup(false);
  assert.equal(result.milestones["core-ready"], 5);
  assert.equal(result.milestones["first-playable"], null);
  assert.equal(result.adapterReadyMs, null);
  assert.equal(result.hostPreparationMs, null);
  assert.equal(result.paint.firstContentfulPaintMs, 0);
  assert.equal(result.paint.firstPaintMs, null);
  assert.equal(result.longTasks.supported, false);
  assert.equal(result.longTasks.count, null);
  assert.ok(result.missing.includes("longTasks"));
  assert.ok(!result.missing.includes("firstContentfulPaintMs"));
});

test("startup drains pending long tasks, bounds samples without undercounting totals and freezes before later audits", () => {
  const s = sandbox();
  for (let i = 0; i < 120; i++)
    s.pending.push({ startTime: i * 60, duration: 55 });
  s.setTime(8000);
  const result = s.window.__qaFinishStartup(true);
  assert.equal(result.longTasks.count, 120);
  assert.equal(result.longTasks.samples.length, 100);
  assert.equal(result.longTasks.totalMs, 6600);
  assert.equal(result.longTasks.maxMs, 55);
  assert.equal(result.longTasks.truncated, true);
  assert.equal(result.adapterReadyMs, 8000);
  assert.equal(s.disconnected(), 1);
  assert.equal(s.listener(), null);
  s.setTime(9000);
  assert.equal(s.window.__qaMarkStartup("first-playable"), false);
  assert.equal(s.window.__qaFinishStartup(true), result);
});

test("pagehide disconnects unfinished startup without claiming adapter readiness", () => {
  const s = sandbox();
  s.listener()();
  assert.equal(s.disconnected(), 1);
  assert.equal(s.window.__qaFinishStartup(true).adapterReadyMs, null);
});

const work = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../work",
);
