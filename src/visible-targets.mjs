// Targets must supply the same live geometry used by their painter. List order
import {
  numericSlack,
  pointSegmentDistance,
  withinInclusive,
} from "./coordinate-space.mjs";
// is back-to-front; a visible blocker consumes the hit without being actionable.
export function pickVisibleTarget(targets, point) {
  for (let i = (targets?.length ?? 0) - 1; i >= 0; i--) {
    const target = targets[i];
    if (target.visible === false || target.enabled === false) continue;
    const hit = target.geometry
      ? shapeContains(target.geometry(), point)
      : target.hit?.(point);
    if (hit) return target.blocksPointer ? null : target;
  }
  return null;
}
export function shapeContains(shape, p) {
  if (!shape || ![p?.x, p?.y].every(Number.isFinite)) return false;
  if (shape.points) {
    const points = shape.points;
    if (
      points.length < 3 ||
      points.some((v) => ![v?.x, v?.y].every(Number.isFinite))
    )
      return false;
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i],
        b = points[j];
      if (
        pointSegmentDistance(p, a, b) <=
        numericSlack(p.x, p.y, a.x, a.y, b.x, b.y)
      )
        return true;
      if (
        a.y > p.y !== b.y > p.y &&
        p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
      )
        inside = !inside;
    }
    return inside;
  }
  const angle = shape.angle ?? 0,
    dx = p.x - shape.x,
    dy = p.y - shape.y,
    x = dx * Math.cos(angle) + dy * Math.sin(angle),
    y = -dx * Math.sin(angle) + dy * Math.cos(angle),
    pad =
      Math.max(0, shape.padding ?? 0) +
      numericSlack(p.x, p.y, shape.x, shape.y);
  if (shape.rx !== undefined) {
    const rx = shape.rx + pad,
      ry = shape.ry + pad;
    return (
      rx > 0 && ry > 0 && withinInclusive((x / rx) ** 2 + (y / ry) ** 2, 0, 1)
    );
  }
  return (
    Number.isFinite(shape.width) &&
    Number.isFinite(shape.height) &&
    shape.width > 0 &&
    shape.height > 0 &&
    withinInclusive(Math.abs(x), 0, shape.width / 2 + pad) &&
    withinInclusive(Math.abs(y), 0, shape.height / 2 + pad)
  );
}
