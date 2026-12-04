import { segmentDistance } from "./path-geometry.mjs";
// Rendering and hook contact share the complete body and tail contours.
export function fishShape(size = 19) {
  return [
    {
      part: "body",
      points: Array.from({ length: 32 }, (_, i) => ({
        x: Math.cos((i / 32) * Math.PI * 2) * size,
        y: Math.sin((i / 32) * Math.PI * 2) * size * 0.58,
      })),
    },
    {
      part: "tail",
      points: [
        { x: -size * 0.7, y: 0 },
        { x: -size * 1.45, y: -size * 0.62 },
        { x: -size * 1.45, y: size * 0.62 },
      ],
    },
  ];
}
export function projectFishShape(project, { x, y, size = 19 }) {
  return fishShape(size).map((shape) => ({
    ...shape,
    points: shape.points.map((p) => project(x + p.x, y + p.y)),
  }));
}
export function projectHookShape(project, { x, y, radius = 6, segments = 24 }) {
  return Array.from({ length: segments + 1 }, (_, i) => {
    const a = (i / segments) * Math.PI * 1.5;
    return project(x + Math.cos(a) * radius, y + Math.sin(a) * radius);
  });
}
const clamp = (x) => Math.max(0, Math.min(1, x));
function inside(p, points) {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i],
      b = points[j];
    if (
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
    )
      hit = !hit;
  }
  return hit;
}
export function sweptFishContact(a, b, { size = 19, hookRadius = 6 } = {}) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    length = dx * dx + dy * dy;
  let best = null;
  for (const shape of fishShape(size)) {
    let distance = Infinity,
      t = 0;
    if (inside(a, shape.points)) {
      distance = 0;
      t = 0;
    } else if (inside(b, shape.points)) {
      distance = 0;
      t = 1;
    }
    for (let i = 0; i < shape.points.length; i++) {
      const u = shape.points[i],
        v = shape.points[(i + 1) % shape.points.length],
        ex = v.x - u.x,
        ey = v.y - u.y,
        den = dx * ey - dy * ex,
        candidates = [
          { distance: segmentDistance(a, u, v), t: 0 },
          { distance: segmentDistance(b, u, v), t: 1 },
          ...[u, v].map((p) => ({
            distance: segmentDistance(p, a, b),
            t: length
              ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / length)
              : 0,
          })),
        ];
      if (Math.abs(den) > 1e-10) {
        const ta = ((u.x - a.x) * ey - (u.y - a.y) * ex) / den,
          tb = ((u.x - a.x) * dy - (u.y - a.y) * dx) / den;
        if (ta >= 0 && ta <= 1 && tb >= 0 && tb <= 1)
          candidates.push({ distance: 0, t: ta });
      }
      for (const candidate of candidates)
        if (candidate.distance < distance) {
          distance = candidate.distance;
          t = candidate.t;
        }
    }
    if (
      distance <= hookRadius + 1e-9 &&
      (!best || distance < best.contourDistance)
    )
      best = { part: shape.part, contourDistance: distance, hookRadius, t };
  }
  return best;
}
