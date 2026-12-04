// Layered energy packets from the timing guide in 一笔断案.
export function paintEnergyRibbon(
  context,
  points,
  { width, halo, body, core, opacity = 1, taper = true },
) {
  if (points.length < 2 || opacity <= 0) return;
  const last = points.length - 1;
  const alpha = context.globalAlpha;
  context.save();
  for (const [scale, color, gain] of [
    [2.8, halo, 0.26],
    [1.32, body, 0.66],
    [0.45, core, 1],
  ]) {
    const edges = points.map(({ x, y }, i) => {
      const a = points[Math.max(0, i - 1)],
        b = points[Math.min(last, i + 1)];
      const dx = b.x - a.x,
        dy = b.y - a.y,
        length = Math.hypot(dx, dy) || 1;
      const u = i / last;
      const shape = taper ? Math.sin(Math.PI * u) ** 0.68 : 0.22 + u * 0.78;
      const half = (width * scale * shape) / 2;
      return [x, y, (-dy / length) * half, (dx / length) * half];
    });
    context.beginPath();
    for (const [i, [x, y, dx, dy]] of edges.entries()) {
      if (i) context.lineTo(x + dx, y + dy);
      else context.moveTo(x + dx, y + dy);
    }
    for (let i = last; i >= 0; i--) {
      const [x, y, dx, dy] = edges[i];
      context.lineTo(x - dx, y - dy);
    }
    context.closePath();
    context.globalAlpha = alpha * opacity * gain;
    context.fillStyle = color;
    context.fill();
  }
  context.restore();
}
