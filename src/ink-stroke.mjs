// Approximate a damped trail with two authored-time samples. Inputs are 2D
// projections of the same 3D anchor at the current and two earlier times.
export function inkLag(now, recent, earlier, maxOffset = 4) {
  const dx = (recent.x - now.x) * 0.64 + (earlier.x - now.x) * 0.36;
  const dy = (recent.y - now.y) * 0.64 + (earlier.y - now.y) * 0.36;
  const distance = Math.hypot(dx, dy),
    scale = distance > maxOffset ? maxOffset / distance : 1;
  return { x: dx * scale, y: dy * scale };
}

// One filled path for pressure-like thickness and a slightly lagged pen tip.
export function appendInkStroke(path, from, to, lag, width = 2) {
  const dx = to.x - from.x,
    dy = to.y - from.y,
    length = Math.hypot(dx, dy);
  if (length < 0.01) return;
  const nx = (-dy * width) / (2 * length),
    ny = (dx * width) / (2 * length);
  const mx = from.x + dx * 0.42,
    my = from.y + dy * 0.42;
  const bx = to.x - dx * 0.23 + lag.x * 0.6,
    by = to.y - dy * 0.23 + lag.y * 0.6;
  const tipX = to.x + lag.x,
    tipY = to.y + lag.y;
  path.moveTo(from.x + nx, from.y + ny);
  path.bezierCurveTo(
    mx + nx * 1.3,
    my + ny * 1.3,
    bx + nx * 0.68,
    by + ny * 0.68,
    tipX,
    tipY,
  );
  path.bezierCurveTo(
    bx - nx * 0.54,
    by - ny * 0.54,
    mx - nx,
    my - ny,
    from.x - nx,
    from.y - ny,
  );
  path.closePath();
}
