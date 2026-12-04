import test from "node:test";
import assert from "node:assert/strict";
import { H2DCamera } from "../src/h2d-camera.mjs";
import {
  prepareLineMesh,
  createLineProjection,
} from "../src/spatial-lines.mjs";
import { compileSpacetime } from "../src/spacetime-tracks.mjs";
import { compactModelJson } from "../tools/compact-model-json.mjs";
import { inkLag, appendInkStroke } from "../src/ink-stroke.mjs";
import { ResourcePipeline } from "../src/resource-pipeline.mjs";

function reference(c, x, h, z) {
  const ca = Math.cos(c.yaw),
    sa = Math.sin(c.yaw),
    ce = Math.cos(c.elevation),
    se = Math.sin(c.elevation);
  const rx = x * ca - z * sa,
    rz = x * sa + z * ca,
    depth = c.distance + rz * ce - h * se,
    scale = c.focal / Math.max(20, depth);
  return {
    x: c.cx + rx * scale,
    y: c.cy - (h * ce + rz * se) * scale,
    scale,
    depth,
    visible: depth > 20,
  };
}
test("H2D keeps the same projection after orbit, direct camera edits and viewport changes", () => {
  const camera = new H2DCamera({ yaw: 0.37 });
  for (const change of [
    () => {},
    () => camera.orbit(0.57),
    () => (camera.elevation = -0.29),
    () => {
      camera.cx = 101;
      camera.cy = 336;
      camera.distance = 471;
      camera.focal = 871;
    },
  ]) {
    change();
    for (const point of [
      [0, 0, 0],
      [12.25, 93, -306],
      [-145, 5.3, 70],
      [48, 5, -990],
    ]) {
      assert.deepEqual(camera.project(...point), reference(camera, ...point));
    }
  }
});
test("line projection keeps coordinates and edge order, clips near edges and reuses a fixed view", () => {
  const model = prepareLineMesh({
    vertices: [-2, 0, -70, 1, 0, 0, 4, 4, 14],
    edges: [0, 1, 1, 2],
  });
  assert.ok(model.edges instanceof Uint16Array);
  const camera = new H2DCamera({ distance: 50, elevation: 0 }),
    calls = [];
  const line = createLineProjection(model, {
    createPath: () => ({
      moveTo(...xy) {
        calls.push(["m", ...xy]);
      },
      lineTo(...xy) {
        calls.push(["l", ...xy]);
      },
    }),
  });
  const first = line.path(camera);
  assert.equal(calls.length, 4);
  assert.deepEqual(
    calls[1],
    calls[2].map((x, i) => (i === 0 ? "l" : x)),
  );
  assert.ok(calls.flatMap((row) => row.slice(1)).every(Number.isFinite));
  assert.equal(line.path(camera), first);
  assert.equal(calls.length, 4);
  camera.cx++;
  assert.notEqual(line.path(camera), first);
  assert.equal(calls.length, 8);
  const vertices = new Float64Array(65537 * 3);
  vertices[1] = -0;
  vertices[3] = Math.PI;
  assert.equal(
    prepareLineMesh({ vertices, edges: [65535, 0] }).edges.BYTES_PER_ELEMENT,
    2,
  );
  const wide = prepareLineMesh({ vertices, edges: [65536, 0] });
  assert.equal(wide.edges.BYTES_PER_ELEMENT, 4);
  assert.deepEqual([...wide.edges], [65536, 0]);
  assert.ok(Object.is(wide.vertices[1], -0));
  assert.equal(wide.vertices[3], Math.PI);
  for (const i of [-1, 65537, 1.1])
    assert.throws(
      () => prepareLineMesh({ vertices, edges: [i, 0] }),
      /outside/,
    );
});
test("the same time resolves one room per actor at the doorway, in either seek order", () => {
  const rooms = ["kitchen", "hall"],
    duration = 10,
    actors = [
      {
        id: "a",
        spans: [
          {
            start: 0,
            end: 6,
            room: "kitchen",
            from: [-3, 0, 1],
            to: [0, 0, 1],
          },
          { start: 6, end: 10, room: "hall", from: [0, 0, 1], to: [4, 0, 1] },
        ],
      },
    ];
  const world = compileSpacetime({ rooms, duration, actors });
  assert.equal(world.actor("a", 100).point[0], 4);
  assert.equal(world.actor("a", -8).point[0], -3);
  assert.equal(world.room("kitchen", 5.999).length, 1);
  const boundary = world.room("hall", 6);
  assert.deepEqual(boundary, [{ id: "a", room: "hall", point: [0, 0, 1] }]);
  assert.deepEqual(world.room("kitchen", 6), []);
  world.room("hall", 7);
  assert.deepEqual(world.room("hall", 6), boundary);
  actors[0].spans[1].from[0] = 100;
  assert.throws(
    () => compileSpacetime({ rooms, duration, actors }),
    /Non-contiguous/,
  );
  assert.deepEqual(world.room("hall", 6), boundary);
});
test("JSON model compaction preserves numeric spelling, Unicode, repeated keys, escaped strings and BOM", () => {
  const expected = String.raw`{"u":"零 \\ \" 甲","v":-0,"v":1.00e+2,"n":9007199254740999,"a":[1,2]}`;
  const source =
    "\ufeff \r\n " +
    expected.replace('"v":-0', '\n "v" : -0 ').replace("[1,2]", "[\n1,\t2 ]") +
    "\t";
  assert.equal(
    compactModelJson(Buffer.from(source)).toString(),
    "\ufeff" + expected,
  );
  assert.throws(() => compactModelJson(Uint8Array.of(0xff)));
  assert.throws(() => compactModelJson(Buffer.from("[1,,2]")));
});
test("ink trails movement, stays bounded, and draws the same curve when sampled again", () => {
  const origin = { x: 25, y: 12 },
    recent = { x: 22, y: 11 },
    earlier = { x: 17, y: 7 };
  assert.deepEqual(inkLag(origin, origin, origin), { x: 0, y: 0 });
  const lag = inkLag(origin, recent, earlier);
  assert.ok(lag.x < 0 && lag.y < 0 && Math.hypot(lag.x, lag.y) <= 4.0000000001);
  const draw = () => {
    const calls = [];
    const path = Object.fromEntries(
      ["moveTo", "bezierCurveTo", "closePath"].map((k) => [
        k,
        (...args) => calls.push([k, ...args]),
      ]),
    );
    appendInkStroke(path, { x: 14, y: 7 }, origin, lag);
    return calls;
  };
  const first = draw();
  assert.deepEqual(first[1].slice(-2), [origin.x + lag.x, origin.y + lag.y]);
  inkLag({ x: 50, y: 100 }, recent, earlier);
  assert.deepEqual(draw(), first);
});
test("inactive settled data can be released without cancelling the current load", async () => {
  const p = new ResourcePipeline();
  let calls = 0;
  p.define("room", () => ({ id: ++calls }));
  const first = p.ensure("room");
  assert.equal(p.release("room"), false);
  const room = await first;
  assert.equal(p.release("room"), true);
  assert.equal(p.summary().ready, 0);
  assert.equal(room.id, 1);
  assert.equal((await p.ensure("room")).id, 2);
  p.dispose();
  assert.equal(p.release("room"), false);
});
