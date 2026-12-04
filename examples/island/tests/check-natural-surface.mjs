import test from "node:test";
import assert from "node:assert/strict";
import { createModel, TOTAL, SIDE } from "../src/habitat/model.mjs";
import { landSurfaceHeight } from "../src/habitat/topography.mjs";
import {
  deformNaturalSurface,
  naturalSurfaceHash,
} from "../src/habitat/natural-surface.mjs";
const model = () => createModel(21, { height: new Uint8Array(TOTAL).fill(1) });
function triangle(points, y = 0.8) {
  return {
    position: Float32Array.from(points.flatMap(([x, z]) => [x, y, z])),
    normal: Float32Array.from([0, 1, 0, 0, 1, 0, 0, 1, 0]),
    color: Uint8Array.from([185, 198, 150, 185, 198, 150, 185, 198, 150]),
    pattern: Uint8Array.from([10, 10, 10]),
    inkId: Uint16Array.from([123, 123, 123]),
    edge: Float32Array.from([9, 9, 9]),
    sway: new Float32Array(3),
  };
}

test("deformed rounded rock and path triangles retain their original x/z silhouettes and source cache", () => {
  const m = model();
  for (let z = 12; z < 20; z++)
    for (let x = 12; x < 20; x++) m.heights[z * SIDE + x] = 3;
  m.edits++;
  const source = triangle([
      [14.1, 14.2],
      [14.9, 14.1],
      [14.8, 14.9],
    ]),
    before = structuredClone(source),
    out = deformNaturalSurface(m, source);
  assert.deepEqual(source, before);
  assert.ok(out.position.length >= source.position.length);
  assert.ok([...out.inkId].every((v) => v === 123));
  assert.ok([...out.pattern].every((v) => v === 10));
  for (let i = 0; i < out.position.length; i += 3) {
    assert.ok(out.position[i] >= 14.1 - 1e-5 && out.position[i] <= 14.9 + 1e-5);
    assert.ok(
      out.position[i + 2] >= 14.1 - 1e-5 && out.position[i + 2] <= 14.9 + 1e-5,
    );
  }
});
test("actual top triangles match continuous foot height on non-planar saddles, not a second overlaid square", () => {
  const m = model();
  m.heights[16 * SIDE + 16] = 7;
  m.heights[17 * SIDE + 17] = 4;
  m.edits++;
  const source = triangle([
      [16.02, 16.04],
      [16.95, 16.13],
      [16.32, 16.96],
    ]),
    out = deformNaturalSurface(m, source);
  for (let i = 0; i < out.position.length; i += 9) {
    for (const weights of [
      [0.2, 0.3, 0.5],
      [0.6, 0.2, 0.2],
      [1 / 3, 1 / 3, 1 / 3],
    ]) {
      const p = [0, 0, 0];
      for (let n = 0; n < 3; n++)
        for (let k = 0; k < 3; k++)
          p[k] += out.position[i + n * 3 + k] * weights[n];
      assert.ok(Math.abs(p[1] - landSurfaceHeight(m, p[0], p[2])) < 2e-5);
    }
  }
});
test("raised connected paths keep their surface lift and slope while water stays at its waterline", () => {
  const m = model();
  m.heights[16 * SIDE + 16] = 5;
  m.edits++;
  const path = deformNaturalSurface(
    m,
    triangle(
      [
        [16.1, 16.1],
        [16.8, 16.1],
        [16.8, 16.8],
      ],
      0.835,
    ),
  );
  for (let i = 0; i < path.position.length; i += 3)
    assert.ok(
      Math.abs(
        path.position[i + 1] -
          landSurfaceHeight(m, path.position[i], path.position[i + 2]) -
          0.035,
      ) < 2e-5,
    );
  const sea = triangle(
      [
        [16.1, 16.1],
        [16.8, 16.1],
        [16.8, 16.8],
      ],
      0.4,
    ),
    water = deformNaturalSurface(m, sea);
  assert.deepEqual(water.position, sea.position);
});
test("chunk hashes include the neighbouring heights which control shared slopes and normal seams", () => {
  const m = model(),
    chunk = { x0: 16, x1: 31, z0: 16, z1: 31 },
    a = naturalSurfaceHash(chunk, m);
  m.heights[20 * SIDE + 14] = 6;
  m.edits++;
  assert.notEqual(naturalSurfaceHash(chunk, m), a);
  const b = naturalSurfaceHash(chunk, m);
  m.heights[40 * SIDE + 40] = 7;
  m.edits++;
  assert.equal(naturalSurfaceHash(chunk, m), b);
});
