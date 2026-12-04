const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export function segmentDistance(p, a, b) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    len = dx * dx + dy * dy,
    t = len ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len, 0, 1) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
// Swept testing uses the whole pointer segment, including coalesced or sparse moves.
export function sweptDiscHit(a, b, obstacles, radius = 0) {
  return (
    obstacles.find((o) => segmentDistance(o, a, b) <= o.r + radius) || null
  );
}
export function inverseGroundDrag(
  stage,
  point,
  offset,
  { minX = -175, maxX = 175, minZ = -160, maxZ = 600 } = {},
) {
  const world = stage.inverseGround(point.x - offset.x, point.y - offset.y);
  return { x: clamp(world.x, minX, maxX), z: clamp(world.z, minZ, maxZ) };
}
