import test from "node:test";
import assert from "node:assert/strict";
import { ResourcePool } from "../src/resource-pool.mjs";
import {
  createRig2D,
  solveTwoLink,
  FootPlant,
  paintBitmapRig,
} from "../src/rig-2d.mjs";
import { PluginRegistry } from "../src/plugin-registry.mjs";
import { rigbySvgPlugin } from "../src/rigby-svg.mjs";
import { pixiRendererPlugin } from "../src/pixi-adapter.mjs";
const flush = () => new Promise((resolve) => setImmediate(resolve));
test("shared leases survive a caller abort and release a resource exactly once", async () => {
  let loads = 0,
    destroyed = 0;
  const pool = new ResourcePool({
    load: async () => {
      loads++;
      return {};
    },
    destroy: () => destroyed++,
  });
  const abort = new AbortController(),
    a = pool.acquire("texture", { signal: abort.signal }),
    b = pool.acquire("texture");
  abort.abort();
  await assert.rejects(a.ready, { name: "AbortError" });
  await b.ready;
  assert.equal(loads, 1);
  assert.equal(destroyed, 0);
  assert.equal(b.release(), true);
  assert.equal(b.release(), false);
  assert.equal(destroyed, 1);
});
test("ignored cancellation cannot leak a late result or delete a replacement lease", async () => {
  let resolveOld,
    destroyed = [];
  const pool = new ResourcePool({
    load: () =>
      new Promise((resolve) => {
        resolveOld = resolve;
      }),
    destroy: (v) => destroyed.push(v),
  });
  const old = pool.acquire("a");
  await flush();
  old.release();
  await assert.rejects(old.ready);
  pool.load = async () => 2;
  const current = pool.acquire("a");
  assert.equal(await current.ready, 2);
  resolveOld(1);
  await flush();
  assert.deepEqual(destroyed, [1]);
  assert.equal(pool.snapshot()[0].refs, 1);
  pool.dispose();
  assert.deepEqual(destroyed, [1, 2]);
  current.release();
  assert.deepEqual(destroyed, [1, 2]);
});
test("failed resource loads can retry and cleanup errors are observable", async () => {
  let errors = 0;
  const pool = new ResourcePool({
    load: async () => {
      throw Error("offline");
    },
    onError: () => errors++,
  });
  const a = pool.acquire("a");
  await assert.rejects(a.ready, /offline/);
  a.release();
  pool.load = async () => 3;
  pool.destroy = () => {
    throw Error("cleanup");
  };
  const b = pool.acquire("a");
  assert.equal(await b.ready, 3);
  b.release();
  assert.equal(errors, 1);
});
test("rig hierarchy is order independent, clamps joints, shares socket transforms and protects root placement", () => {
  const rig = createRig2D({
    bones: [
      { id: "hand", parent: "root", bind: [5, 0], limits: [-45, 45] },
      { id: "root", bind: [0, 0] },
    ],
    sockets: [{ id: "grip", bone: "hand", offset: [2, 0] }],
  });
  const sample = rig.sample({
    position: { x: 10, y: 20 },
    scale: 2,
    pose: { root: { x: 99 }, hand: { angle: 90 } },
  });
  assert.deepEqual(sample.clamped, ["hand"]);
  assert.equal(sample.world.get("root")[4], 10);
  assert.ok(Math.abs(sample.sockets.grip.x - (20 + Math.SQRT2 * 2)) < 1e-8);
  assert.throws(
    () =>
      createRig2D({
        bones: [
          { id: "r", bind: [0, 0] },
          { id: "a", parent: "b", bind: [0, 0] },
          { id: "b", parent: "a", bind: [0, 0] },
        ],
      }),
    /Cyclic/,
  );
  assert.throws(
    () => rig.sample({ pose: { hand: { angle: NaN } } }),
    /Non-finite/,
  );
});
test("IK preserves lengths, unreachable targets stay bounded, contact locks release and bitmap state unwinds", () => {
  const q = solveTwoLink({
    root: { x: 0, y: 0 },
    target: { x: 100, y: 0 },
    lengthA: 6,
    lengthB: 4,
  });
  assert.equal(q.reachable, false);
  assert.ok(q.error > 89);
  const p = new FootPlant();
  p.update({ supporting: true, worldPoint: { x: 1, y: 2 } });
  assert.deepEqual(p.update({ supporting: true, worldPoint: { x: 8, y: 9 } }), {
    x: 1,
    y: 2,
  });
  p.reset();
  assert.deepEqual(
    p.update({ supporting: false, worldPoint: { x: 8, y: 9 } }),
    { x: 8, y: 9 },
  );
  let depth = 0;
  const ctx = {
    save() {
      depth++;
    },
    restore() {
      depth--;
    },
    transform() {},
    drawImage() {
      throw Error("paint");
    },
  };
  assert.throws(
    () =>
      paintBitmapRig(ctx, { world: new Map([["r", [1, 0, 0, 1, 0, 0]]]) }, [
        { bone: "r", image: {}, x: 0, y: 0, width: 1, height: 1 },
      ]),
    /paint/,
  );
  assert.equal(depth, 0);
});
test("Rigby installs independently and Pixi shares the caller scheduler and ownership", () => {
  const registry = new PluginRegistry();
  registry.install(rigbySvgPlugin);
  assert.equal(typeof registry.get("rigby-svg").bindRigbySprite, "function");
  let draws = 0,
    destroys = 0;
  const renderer = {
    canvas: {},
    render: () => draws++,
    resize() {},
    destroy: () => destroys++,
  };
  registry.install(pixiRendererPlugin({ renderer, stage: {} }));
  registry.get("renderer").draw();
  assert.equal(draws, 1);
  registry.dispose();
  assert.equal(destroys, 0);
  const owned = new PluginRegistry();
  owned.install(
    pixiRendererPlugin({ renderer, stage: {}, ownsRenderer: true }),
  );
  owned.dispose();
  assert.equal(destroys, 1);
});
