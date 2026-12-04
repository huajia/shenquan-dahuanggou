import { paintMappedTriangle } from "./height-terrain.mjs";
import { surfaceRaster } from "./surface-raster.mjs";

// A flat surface is projective, not affine. Subdivide along its depth until
// midpoint/centroid displacement is below a screen-space error budget. The
// bounded mesh paints directly into the stage's existing canvas.
export function surfaceMesh({
  project,
  x,
  y,
  width,
  height,
  lift = 7,
  flip = 1,
  tolerance = 0.2,
  maxBands = 256,
}) {
  const w = width * Math.max(0.035, Math.abs(flip)),
    at = (u, v) => project(x + (u / width - 0.5) * w, y + v - height / 2, lift),
    triangles = [];
  let bands = 0,
    maxError = 0;
  function triangle(uv) {
    const points = uv.map((p) => at(p.x, p.y));
    let error = 0;
    for (const weights of [
      [0.5, 0.5, 0],
      [0, 0.5, 0.5],
      [0.5, 0, 0.5],
      [1 / 3, 1 / 3, 1 / 3],
    ]) {
      const u = uv.reduce((n, p, i) => n + p.x * weights[i], 0),
        v = uv.reduce((n, p, i) => n + p.y * weights[i], 0),
        q = at(u, v),
        px = points.reduce((n, p, i) => n + p.x * weights[i], 0),
        py = points.reduce((n, p, i) => n + p.y * weights[i], 0);
      error = Math.max(error, Math.hypot(q.x - px, q.y - py));
    }
    return { uv, points, error };
  }
  function band(top, bottom, depth) {
    const a = { x: 0, y: top },
      b = { x: width, y: top },
      c = { x: width, y: bottom },
      d = { x: 0, y: bottom },
      pair = [triangle([a, b, c]), triangle([a, c, d])],
      error = Math.max(...pair.map((t) => t.error));
    if (error > tolerance && 2 ** depth < maxBands) {
      const middle = (top + bottom) / 2;
      band(top, middle, depth + 1);
      band(middle, bottom, depth + 1);
    } else {
      bands++;
      maxError = Math.max(maxError, error);
      triangles.push(...pair);
    }
  }
  band(0, height, 0);
  return { triangles, bands, maxError };
}

// Bake layered artwork once before clipping; cached artwork is invalidated by
// an explicit content version, never by camera movement. Opaque surface backing
// is required; free-standing alpha sprites use the stage sprite path.
export function surfacePatch(
  stage,
  {
    project,
    x,
    y,
    width,
    height,
    lift = 7,
    thickness = 6,
    flip = 1,
    paint,
    cacheKey,
    cacheVersion = 0,
  },
) {
  const w = width * Math.max(0.035, Math.abs(flip)),
    corners = [
      [-w / 2, -height / 2],
      [w / 2, -height / 2],
      [w / 2, height / 2],
      [-w / 2, height / 2],
    ],
    points = corners.map(([px, py]) => project(x + px, y + py, lift)),
    bottom = corners.map(([px, py]) =>
      project(x + px, y + py, lift - thickness),
    ),
    all = [...points, ...bottom],
    left = Math.min(...all.map((p) => p.x)) - 2,
    right = Math.max(...all.map((p) => p.x)) + 2,
    top = Math.min(...all.map((p) => p.y)) - 2,
    end = Math.max(...all.map((p) => p.y)) + 2;
  return stage.queueDraw({
    z: points.reduce((n, p) => n + p.depth, 0) / 4,
    bounds: { x: (left + right) / 2, y: end, w: right - left, h: end - top },
    draw: (c) => {
      for (const edge of [
        [1, 2],
        [2, 3],
      ])
        stage.polygon(
          [points[edge[0]], points[edge[1]], bottom[edge[1]], bottom[edge[0]]],
          "#b59397",
          "#947489",
        );
      const mesh = surfaceMesh({ project, x, y, width, height, lift, flip }),
        image = surfaceRaster(stage, {
          width,
          height,
          paint,
          key: cacheKey,
          version: cacheVersion,
        });
      c.save();
      c.beginPath();
      points.forEach((v, i) => (i ? c.lineTo(v.x, v.y) : c.moveTo(v.x, v.y)));
      c.closePath();
      c.clip();
      for (const t of mesh.triangles)
        paintMappedTriangle(
          c,
          t.points,
          t.uv,
          (cc) =>
            cc.drawImage(
              image,
              0,
              0,
              image.width,
              image.height,
              0,
              0,
              width,
              height,
            ),
          0.8,
        );
      c.restore();
      stage.polygon(points, "#00000000", "#96758b");
    },
  });
}
