import test from "node:test";
import assert from "node:assert/strict";
import { HeightField } from "../src/height-field.mjs";
import { TerrainSphere } from "../src/terrain-sphere.mjs";
import { bakePropContact } from "../src/prop-contact-track.mjs";
import {
  paperBody,
  moveInkAnchor,
  inkLimbContact,
} from "../src/ink-motion-body.mjs";
import { H2DCamera } from "../src/h2d-camera.mjs";
import { perspectiveEye } from "../src/spatial-occlusion.mjs";
import { createInkShader } from "../src/ink-shader.mjs";

const field = new HeightField({
  heights: [
    [0, 0, 0],
    [0, 12, 0],
    [0, 0, 0],
  ],
  x: -10,
  z: -10,
  cellX: 10,
  cellZ: 10,
});
test("terrain sphere uses the rendered triangle surface and fixed steps for bounce and gravity", () => {
  const settings = {
    field,
    position: [-7, 18, -7],
    velocity: [0, -5, 0],
    radius: 1.2,
    gravity: 160,
    restitution: 0.4,
  };
  const a = new TerrainSphere(settings),
    b = new TerrainSphere(settings);
  for (let i = 0; i < 60; i++) a.step(10);
  for (let i = 0; i < 15; i++) b.step(40);
  const state = a.snapshot();
  assert.deepEqual(state, b.snapshot());
  assert.equal(state.steps, 72);
  assert.ok(state.impacts >= 1);
  assert.ok(state.position[0] < -7);
  assert.ok(state.position.every(Number.isFinite));
  assert.ok(state.velocity.every(Number.isFinite));
});
test("paper terrain contact comes from the rendered lobe and sleep restores the exact sphere", () => {
  const flat = new HeightField({
    heights: [
      [0, 0],
      [0, 0],
    ],
    x: -100,
    z: -100,
    cellX: 200,
    cellZ: 200,
  });
  const body = new TerrainSphere({
    field: flat,
    position: [0, 8, 0],
    velocity: [18, -32, 0],
    radius: 4,
    shapeAt: paperBody,
  });
  const camera = new H2DCamera();
  let contact;
  for (let i = 0; i < 30 && !contact; i++) {
    body.step(1000 / 120);
    contact = body.lastContact;
  }
  assert.ok(contact?.partId > 0);
  assert.ok(Math.abs(contact.point[1]) < 1e-8);
  assert.deepEqual(paperBody(4, body.steps, 35, 0, 0), [
    { id: 0, offset: [0, 0, 0], radius: 4 },
  ]);
  assert.notDeepEqual(
    paperBody(4, body.steps, 35, 0, 0.5),
    paperBody(4, body.steps, 35),
  );
  const part = body.shape.find((row) => row.id === contact.partId);
  assert.ok(part);
  const shot = body.snapshot(),
    shape = structuredClone(body.shape);
  const paths = [];
  const previous = globalThis.Path2D;
  globalThis.Path2D = class {
    points = [];
    moveTo(...point) {
      this.points.push(point);
    }
    lineTo(...point) {
      this.points.push(point);
    }
    closePath() {}
  };
  try {
    const context = {
      save() {},
      restore() {},
      stroke() {},
      clip() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      fill(path) {
        paths.push(path.points);
      },
      createLinearGradient() {
        return { addColorStop() {} };
      },
    };
    const shader = createInkShader();
    const draw = () =>
      shader.body(context, {
        position: body.position,
        shape: body.shape,
        eye: perspectiveEye(camera),
        project: camera.project.bind(camera),
      });
    assert.ok(draw());
    camera.orbit(0.9);
    assert.ok(draw());
    assert.notDeepEqual(paths[0], paths[1]);
  } finally {
    if (previous) globalThis.Path2D = previous;
    else delete globalThis.Path2D;
  }
  assert.deepEqual(body.snapshot(), shot);
  assert.deepEqual(body.shape, shape);
  assert.deepEqual(body.lastContact, contact);
  body.sleep();
  assert.deepEqual(body.shape, [{ id: 0, offset: [0, 0, 0], radius: 4 }]);
  assert.deepEqual(body.velocity, [0, 0, 0]);
  assert.ok(!body.collision.overlap(body.position, 4));
});

test("moving ink tips change the world-space capsule contact and a still pose has no phase drift", () => {
  const from = [0, 0, 0],
    tip = [3, 0, 0];
  const to = moveInkAnchor(tip, 2, 18, 1, 2);
  assert.notDeepEqual(to, tip);
  assert.notDeepEqual(moveInkAnchor(tip, 3, 18, 1, 2), to);
  assert.equal(moveInkAnchor(tip, 99, 0, 1, 2), tip);
  const center = to.map((value) => value * (1 + 0.3 / Math.hypot(...to)));
  const hit = inkLimbContact({ from, to, radius: 0.25 }, center, 0.2);
  assert.ok(hit);
  assert.ok(
    Math.abs(Math.hypot(...hit.point.map((n, i) => n - to[i])) - 0.25) < 1e-10,
  );
  assert.equal(
    inkLimbContact({ from, to: tip, radius: 0.25 }, center, 0.2),
    null,
  );
  const upright = { from: [0, 0, 0], to: [0, 1, 0], radius: 0.25 };
  assert.ok(inkLimbContact(upright, [0, 0.5, 0]).normal.every(Number.isFinite));
});

test("a prop contact produces a reusable physics landing anchor, independent of seek order", () => {
  const plan = bakePropContact({
    field: new HeightField({
      heights: [
        [0, 0],
        [0, 0],
      ],
      x: -50,
      z: -50,
      cellX: 100,
      cellZ: 100,
    }),
    trigger: { origin: [-25, 24, 2], velocity: [70, 0, 0], radius: 1 },
    prop: {
      position: [0, 24, 2],
      radius: 5,
      transfer: 0.58,
      restitution: 0.16,
      rollingDrag: 2,
      gravity: 155,
    },
    duration: 2400,
  });
  assert.ok(plan.hit);
  assert.ok(plan.landing);
  assert.ok(plan.landing.point.every(Number.isFinite));
  const a = plan.sample(plan.landing.time + 250),
    b = plan.sample(120),
    c = plan.sample(plan.landing.time + 250);
  assert.ok(a.prop.every(Number.isFinite));
  assert.ok(b.trigger);
  assert.equal(b.prop[1], 24);
  assert.equal(plan.landing.point[1], 0);
  assert.deepEqual(a, c);
  assert.ok(plan.landing.time >= plan.hit.time);
});
test("invalid contact plans cannot silently produce a fake fall", () => {
  assert.throws(
    () =>
      bakePropContact({
        field,
        trigger: { origin: [0, 0], velocity: [0, 0, 0] },
        prop: { position: [0, 0, 0], radius: 2, transfer: 0.2 },
        duration: 100,
      }),
    /Invalid/,
  );
});
