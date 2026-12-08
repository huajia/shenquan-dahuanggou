import test from "node:test";
import assert from "node:assert/strict";
import { AdaptiveQuality } from "../src/adaptive-quality.mjs";
import { meadowQuality, drawMeadowPetals } from "../src/meadow-field.mjs";
const setup = () =>
  new AdaptiveQuality({
    windowMs: 300,
    minSamples: 4,
    downCooldownMs: 300,
    upCooldownMs: 600,
    recoveryWindows: 2,
  });
function feed(q, start, count, gap, cpu = 2, extra = {}) {
  for (let i = 0; i < count; i++)
    q.observe({ now: start + i * gap, cpuMs: cpu, ...extra });
  return start + count * gap;
}
test("explicit starting level initializes actual detail, preserves auto recovery and never overrides manual selection", () => {
  const q = new AdaptiveQuality({
    initialLevel: "balanced",
    windowMs: 300,
    minSamples: 4,
    recoveryWindows: 2,
  });
  assert.equal(q.snapshot().id, "balanced");
  assert.equal(q.snapshot().detail, 0.65);
  assert.equal(q.snapshot().changes, 0);
  const t = feed(q, 0, 80, 16.67, 1);
  assert.equal(q.snapshot().id, "full");
  q.setMode("economy");
  feed(q, t, 200, 16.67, 1);
  assert.equal(q.snapshot().id, "economy");
  assert.equal(new AdaptiveQuality().snapshot().id, "full");
  assert.equal(
    new AdaptiveQuality({
      levels: [
        { id: "low", detail: 0.3 },
        { id: "high", detail: 1 },
      ],
      initialLevel: "low",
    }).snapshot().detail,
    0.3,
  );
  assert.throws(
    () => new AdaptiveQuality({ initialLevel: "missing" }),
    /Unknown initial/,
  );
});
test("rendered slow frames lower detail, sustained headroom restores it gradually with bounded windows", () => {
  const q = setup();
  let t = feed(q, 0, 30, 50, 25);
  assert.equal(q.snapshot().id, "economy");
  assert.equal(q.snapshot().reason, "over-budget");
  const detail = q.snapshot().detail;
  t = feed(q, t, 160, 1000 / 60);
  assert.equal(q.snapshot().id, "full");
  assert.equal(q.snapshot().reason, "recovered");
  assert.ok(q.snapshot().detail > detail);
  assert.ok(q.snapshot().lastWindow.samples <= 240);
  assert.ok(q.snapshot().changes >= 4);
});
test("pauses, backwards clocks and target changes start fresh windows; deliberate 24fps does not lower quality", () => {
  const q = setup();
  let t = feed(q, 0, 15, 1000 / 24, 2, { targetFps: 24 });
  assert.equal(q.snapshot().id, "full");
  q.observe({ now: t, cpuMs: 0, active: false });
  q.observe({ now: t + 60000, cpuMs: 2 });
  assert.equal(q.count, 0);
  assert.equal(q.snapshot().id, "full");
  q.observe({ now: 0, cpuMs: 2 });
  assert.equal(q.cooldownUntil, 0);
  t = feed(q, 16, 60, 1000 / 60);
  assert.equal(q.snapshot().id, "full");
  assert.equal(q.snapshot().changes, 0);
});
test("isolated hitch is not a sustained overload, manual choice persists, invalid input cannot corrupt observations", () => {
  const q = setup();
  let t = feed(q, 0, 15, 16.67);
  q.observe({ now: t + 100, cpuMs: 95 });
  t = feed(q, t + 117, 50, 16.67);
  assert.equal(q.snapshot().id, "full");
  q.setMode("economy");
  t = feed(q, t, 200, 16.67);
  assert.equal(q.snapshot().id, "economy");
  assert.ok(Math.abs(q.snapshot().detail - 0.35) < 0.001);
  q.setMode("auto");
  feed(q, t, 200, 16.67);
  assert.equal(q.snapshot().id, "full");
  assert.throws(() => q.observe({ now: NaN, cpuMs: 2 }));
  assert.throws(() => q.setMode("ultra"));
  assert.throws(
    () =>
      new AdaptiveQuality({
        levels: [
          { id: "x", detail: 1 },
          { id: "x", detail: 2 },
        ],
      }),
  );
});
test("host quality can both reduce and restore grass, with fewer decorative petals and unchanged input data", () => {
  let draws = 0;
  const ctx = new Proxy(
      {},
      {
        get: () => () => {
          draws++;
        },
        set: () => true,
      },
    ),
    stage = {
      ctx,
      height: 640,
      visualQuality: { id: "economy", detail: 0.35 },
    },
    keys = Object.keys(stage);
  assert.equal(meadowQuality(stage), "economy");
  drawMeadowPetals(stage, 100);
  const low = draws;
  draws = 0;
  stage.visualQuality = { id: "full", detail: 1 };
  assert.equal(meadowQuality(stage), "full");
  drawMeadowPetals(stage, 100);
  assert.ok(draws > low);
  assert.deepEqual(Object.keys(stage), keys);
});
