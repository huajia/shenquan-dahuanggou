import { EnvironmentLight } from "./environment-light.mjs";

const light = new EnvironmentLight({ ambient: 0.69, diffuse: 0.33 });
const dot = (a, b) =>
  a.reduce((sum, value, index) => sum + value * b[index], 0);
const add = (a, b, factor = 1) =>
  a.map((value, index) => value + factor * b[index]);
const cross = ([x, y, z], [a, b, c]) => [
  y * c - z * b,
  z * a - x * c,
  x * b - y * a,
];
const unit = (value) =>
  value.map((component) => component / Math.hypot(...value));
const turn = Math.PI * 2;
const ring = Array.from({ length: 40 }, (_, index) => {
  const angle = (index / 40) * turn;
  return [Math.cos(angle), Math.sin(angle)];
});

function sphereContour(project, center, radius, eye, stride = 1) {
  const towardsEye = add(eye, center, -1);
  const distance = Math.hypot(...towardsEye);
  if (distance <= radius) return [];
  const forward = unit(towardsEye);
  const right = unit(
    cross(Math.abs(forward[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0], forward),
  );
  const up = cross(forward, right);
  const tangentCenter = add(center, forward, radius ** 2 / distance);
  const tangentRadius = radius * Math.sqrt(1 - (radius / distance) ** 2);
  const points = [];
  for (let index = 0; index < ring.length; index += stride) {
    const [x, y] = ring[index];
    const point = project(
      ...add(
        add(tangentCenter, right, x * tangentRadius),
        up,
        y * tangentRadius,
      ),
    );
    if (!point.visible) return [];
    points.push(point);
  }
  return points;
}

function appendContour(path, points) {
  points.forEach(({ x, y }, index) =>
    index ? path.lineTo(x, y) : path.moveTo(x, y),
  );
  path.closePath();
}

function convexOutline(points) {
  points.sort((a, b) => a.x - b.x || a.y - b.y);
  const turnOf = (a, b, c) =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const lower = [],
    upper = [];
  function push(chain, point) {
    while (chain.length > 1 && turnOf(chain.at(-2), chain.at(-1), point) <= 0)
      chain.pop();
    chain.push(point);
  }
  for (let i = 0; i < points.length; i++) {
    push(lower, points[i]);
    push(upper, points[points.length - 1 - i]);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

export function createInkShader({
  ink = "#3e3424",
  paper = "#fff4d9",
  mainWidth = 1.25,
  detailWidth = 0.62,
  environment = light,
  foldedPaper = false,
} = {}) {
  const { x, y, z } = environment.direction;
  const lightDirection = [x, y, z];
  const tone = (normal) =>
    environment.shade(paper, { x: normal[0], y: normal[1], z: normal[2] });
  function body(context, { position, shape, eye, project, paintSurface }) {
    const screen = project(...position);
    if (!screen.visible) return false;
    const path = new Path2D();
    let extent = 0;
    for (const part of shape) {
      const contour = sphereContour(
        project,
        add(position, part.offset),
        part.radius,
        eye,
      );
      if (!contour.length) continue;
      appendContour(path, contour);
      extent = Math.max(extent, Math.hypot(...part.offset) + part.radius);
    }
    if (!extent) return false;
    const facing = unit(add(eye, position, -1));
    const across = add(lightDirection, facing, -dot(lightDirection, facing));
    const bright = project(...add(position, across, extent));
    const span = Math.hypot(bright.x - screen.x, bright.y - screen.y);
    let fill = tone(facing);
    if (!foldedPaper && span > 0.01) {
      const dx = ((bright.x - screen.x) * extent * screen.scale) / span;
      const dy = ((bright.y - screen.y) * extent * screen.scale) / span;
      fill = context.createLinearGradient(
        screen.x - dx,
        screen.y - dy,
        screen.x + dx,
        screen.y + dy,
      );
      fill.addColorStop(0, tone(unit(across.map((value) => -value))));
      fill.addColorStop(0.46, tone(facing));
      fill.addColorStop(0.86, tone(unit(add(facing, across, 2.2))));
      fill.addColorStop(1, tone(unit(across)));
    }
    context.save();
    context.lineJoin = "round";
    context.lineWidth = mainWidth * 2;
    context.strokeStyle = ink;
    context.stroke(path);
    context.fillStyle = foldedPaper ? paper : fill;
    context.fill(path);
    // Secondary folds lie on the deformed lobes and appear only on exposed fronts.
    context.clip(path);
    paintSurface?.(context, { position, facing, extent, screen });
    if (foldedPaper) {
      const acrossLight =
        span > 0.01
          ? unit(across)
          : unit(
              cross(facing, Math.abs(facing[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0]),
            );
      const along = cross(facing, acrossLight);
      const shapePhase =
        shape.reduce(
          (delta, part) =>
            delta +
            (part.offset[0] + part.offset[1] - part.offset[2]) *
              ((part.id % 3) - 1),
          0,
        ) / extent;
      const local = (x, y) =>
        project(
          ...add(add(position, acrossLight, extent * x), along, extent * y),
        );
      const fold = [
        [-0.24 - shapePhase * 0.27, -0.29],
        [0.04 + shapePhase * 0.3, 0.07],
        [-0.12 - shapePhase * 0.2, 0.56],
      ];
      function facet(vertices, normal) {
        context.fillStyle = tone(
          unit(add(add(facing, acrossLight, normal[0]), along, normal[1])),
        );
        context.beginPath();
        appendContour(
          context,
          vertices.map(([x, y]) => local(x, y)),
        );
        context.fill();
      }
      facet(
        [[-2, -2], [0.57, -1.3], ...fold, [-0.61, 1.45], [-2, 2]],
        [-2.2, -0.3],
      );
      facet(
        [[0.57, -1.3], [1.8, -1.4], [1.6, 0.72], fold[1], fold[0]],
        [1.7, -0.25],
      );
      facet(
        [[1.6, 0.72], [1, 1.5], [-0.61, 1.45], fold[2], fold[1]],
        [-0.52, 1.9],
      );
      context.strokeStyle = ink;
      context.lineWidth = Math.min(detailWidth, extent * screen.scale * 0.19);
      context.globalAlpha *= 0.69;
      context.beginPath();
      for (const [index, [x, y]] of fold.entries()) {
        const p = local(x, y);
        if (index) context.lineTo(p.x, p.y);
        else context.moveTo(p.x, p.y);
      }
      context.stroke();
    }
    context.lineWidth = detailWidth;
    context.lineCap = "round";
    context.globalAlpha *= 0.43;
    for (const part of shape.slice(1)) {
      const reach = Math.hypot(...part.offset);
      if (!reach) continue;
      const outward = unit(part.offset);
      if (dot(outward, facing) < 0.35) continue;
      const center = add(position, part.offset);
      const tangent = unit(
        cross(Math.abs(outward[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0], outward),
      );
      const crease = [-0.34, 0, 0.33].map((side, index) =>
        add(
          center,
          unit(
            add(
              add(outward, tangent, side),
              cross(outward, tangent),
              index === 1 ? 0.12 : -0.1,
            ),
          ),
          part.radius,
        ),
      );
      if (
        crease.some((point) =>
          shape.some(
            (other) =>
              other !== part &&
              Math.hypot(...add(point, add(position, other.offset), -1)) <
                other.radius,
          ),
        )
      )
        continue;
      const [a, b, c] = crease.map((point) => project(...point));
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      context.lineTo(c.x, c.y);
      context.stroke();
    }
    context.restore();
    return true;
  }

  function limb(
    context,
    { geometry, project, eye, segments = (from, to) => [{ from, to }] },
  ) {
    const { from, to, radius } = geometry;
    const path = new Path2D();
    let drawn = false;
    for (const span of segments(from, to)) {
      const start = sphereContour(project, span.from, radius, eye, 4);
      const end = sphereContour(project, span.to, radius, eye, 4);
      if (!start.length || !end.length) continue;
      appendContour(path, convexOutline(start.concat(end)));
      drawn = true;
    }
    if (drawn) {
      context.save();
      context.fillStyle = ink;
      context.fill(path);
      context.restore();
    }
    return drawn;
  }

  return { body, limb };
}
