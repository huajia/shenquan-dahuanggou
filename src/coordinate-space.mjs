const finite = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y);
export function numericSlack(...values) {
  return (
    32 *
    Number.EPSILON *
    Math.max(1, ...values.filter(Number.isFinite).map(Math.abs))
  );
}
// Numerical slack is not a touch expansion. Product padding is specified separately.
export function withinInclusive(value, min, max) {
  return (
    Number.isFinite(value) &&
    Number.isFinite(min) &&
    Number.isFinite(max) &&
    max >= min &&
    value >= min - numericSlack(value, min, max) &&
    value <= max + numericSlack(value, min, max)
  );
}
export function pointSegmentDistance(p, a, b) {
  if (!finite(p) || !finite(a) || !finite(b)) return Infinity;
  const dx = b.x - a.x,
    dy = b.y - a.y,
    len = dx * dx + dy * dy,
    t = len
      ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len))
      : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
export function clientToLogical(
  client,
  rect,
  { width, height, paddingX = 0 } = {},
) {
  if (
    !finite(client) ||
    ![
      rect?.left,
      rect?.top,
      rect?.width,
      rect?.height,
      width,
      height,
      paddingX,
    ].every(Number.isFinite) ||
    rect.width <= 0 ||
    rect.height <= 0 ||
    width <= 0 ||
    height <= 0 ||
    paddingX < 0
  )
    return null;
  return {
    x:
      ((client.x - rect.left) / rect.width) * (width + paddingX * 2) - paddingX,
    y: ((client.y - rect.top) / rect.height) * height,
  };
}
export function logicalToClient(
  point,
  rect,
  { width, height, paddingX = 0 } = {},
) {
  if (
    !clientToLogical({ x: rect?.left, y: rect?.top }, rect, {
      width,
      height,
      paddingX,
    }) ||
    !finite(point)
  )
    return null;
  return {
    x: rect.left + ((point.x + paddingX) / (width + paddingX * 2)) * rect.width,
    y: rect.top + (point.y / height) * rect.height,
  };
}
export function snapPaintPixel(value, scale = 1) {
  if (!Number.isFinite(value) || !Number.isFinite(scale) || scale <= 0)
    throw Error("Invalid paint pixel scale");
  return Math.round(value * scale) / scale;
}

// A project opts in by rotating the Canvas and its semantic controls
// together. These are inverse quarter-turns in CSS pixels.
export function unturnClientPoint(x, y, turn = 0) {
  if (turn === 1) return { x: y, y: -x };
  if (turn === -1) return { x: -y, y: x };
  return { x, y };
}
export function unturnClientRect(rect, turn = 0) {
  if (!turn) return rect;
  const { left, top, right, bottom, width, height } = rect;
  return turn === 1
    ? {
        x: top,
        y: -right,
        left: top,
        top: -right,
        right: bottom,
        bottom: -left,
        width: height,
        height: width,
      }
    : {
        x: -bottom,
        y: left,
        left: -bottom,
        top: left,
        right: -top,
        bottom: right,
        width: height,
        height: width,
      };
}
