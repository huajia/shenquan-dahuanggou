import test from "node:test";
import assert from "node:assert/strict";
import { H2DCamera } from "../src/h2d-camera.mjs";
import {
  perspectiveEye,
  prepareOpaqueBox,
  createBoxSight,
  projectOpaqueBoxes,
} from "../src/spatial-occlusion.mjs";

test("an opaque bed deck hides the same actor from above and leaves the under-bed view open", () => {
  const deck = prepareOpaqueBox({
    min: [-4, 2, -4],
    max: [4, 3, 5],
    style: "wood",
  });
  const body = [0, 0.8, 1],
    leg = [0.5, 0.3, 3],
    head = [0, 1, 0];
  const above = createBoxSight([deck], [0, 10, -8]);
  assert.equal(above.point(head), false);
  assert.deepEqual(above.segments(head, leg), []);
  const below = createBoxSight([deck], [0, 1.4, -8]);
  assert.equal(below.point(head), true);
  assert.deepEqual(below.segments(head, leg), [
    { from: head, to: leg, tip: true },
  ]);
  assert.equal(above.point(body), false);
  assert.equal(above.point([0, 8, -7]), true);
});

test("box sight clips only the covered middle of a segment and combines multiple obstacles", () => {
  const box = prepareOpaqueBox({ min: [-1, -1, 2], max: [1, 1, 4] });
  const sight = createBoxSight([box], [0, 0, 0]);
  const spans = sight.segments([-5, 0, 6], [5, 0, 6]);
  assert.equal(spans.length, 2);
  assert.equal(spans[0].tip, false);
  assert.equal(spans[1].tip, true);
  assert.ok(Math.abs(spans[0].to[0] + 3) < 1e-6);
  assert.ok(Math.abs(spans[1].from[0] - 3) < 1e-6);
  assert.equal(sight.point([0, 0, 1]), true);
  assert.equal(sight.point([0, 0, 6]), false);
  const second = prepareOpaqueBox({ min: [1.2, -1, 2], max: [5, 1, 4] });
  const two = createBoxSight([box, second], [0, 0, 0]);
  const joint = two.segments([-5, 0, 6], [5, 0, 6]);
  assert.equal(joint.length, 1);
  assert.ok(Math.abs(joint[0].to[0] + 3) < 1e-6);
});
test("camera depth and box normals share one world reference, with separate contour and face edge weights", () => {
  const camera = new H2DCamera({ yaw: -0.4, elevation: 0.69, distance: 460 });
  const target = [240, 0, 0],
    eye = perspectiveEye(camera, target);
  const project = (x, y, z) => camera.project(x - target[0], y, z);
  assert.ok(Math.abs(project(...eye).depth) < 1e-8);
  const box = prepareOpaqueBox({
    min: [210, 0, -14],
    max: [284, 31, 71],
    style: "wood",
  });
  const planes = projectOpaqueBoxes([box], eye, project);
  assert.equal(planes.length, 3);
  const outlines = planes.flatMap((f) => f.outline);
  assert.equal(outlines.filter((x) => x === 2).length, 6);
  assert.equal(outlines.filter((x) => x === 1).length, 3);
});
