// A fixed oblique book: cover callback shares its local rectangle with hit
// testing and future raster replacement. No offscreen canvas or CSS animation.
export function paintBook(
  stage,
  { x, y, width, height, depth = 10, angle = 0, lift = 0, cover, alpha = 1 },
) {
  const corners = [
      [-width / 2, -height],
      [width / 2, -height],
      [width / 2, 0],
      [-width / 2, 0],
      [-width / 2 + depth, -height - depth],
      [width / 2 + depth, -height - depth],
      [width / 2 + depth, -depth],
    ].map(([px, py]) => ({
      x: x + px * Math.cos(angle) - py * Math.sin(angle),
      y: y - lift + px * Math.sin(angle) + py * Math.cos(angle),
    })),
    xs = corners.map((p) => p.x),
    ys = corners.map((p) => p.y),
    left = Math.min(...xs) - 2,
    right = Math.max(...xs) + 2,
    top = Math.min(...ys) - 2,
    bottom = Math.max(...ys) + 2,
    bounds = {
      x: (left + right) / 2,
      y: bottom,
      w: right - left,
      h: bottom - top,
    };
  return stage.queueDraw({
    z: 0,
    bounds,
    alpha,
    draw: (c) => {
      c.save();
      c.translate(x, y - lift);
      c.rotate(angle);
      c.strokeStyle = "#947187";
      c.lineWidth = 1.2;
      const left = -width / 2,
        right = width / 2,
        top = -height;
      c.fillStyle = "#d4c3ad";
      c.beginPath();
      c.moveTo(left, top);
      c.lineTo(left + depth, top - depth);
      c.lineTo(right + depth, top - depth);
      c.lineTo(right, top);
      c.closePath();
      c.fill();
      c.stroke();
      c.fillStyle = "#b29a9d";
      c.beginPath();
      c.moveTo(right, top);
      c.lineTo(right + depth, top - depth);
      c.lineTo(right + depth, -depth);
      c.lineTo(right, 0);
      c.closePath();
      c.fill();
      c.stroke();
      c.save();
      c.beginPath();
      c.rect(left, top, width, height);
      c.clip();
      c.translate(left, top);
      cover(c, width, height);
      c.restore();
      c.strokeRect(left, top, width, height);
      c.strokeStyle = "#eee3ce";
      c.lineWidth = 1;
      for (let py = top + 9; py < -8; py += 5) {
        c.beginPath();
        c.moveTo(right + 2, py);
        c.lineTo(right + depth - 2, py - depth + 3);
        c.stroke();
      }
      c.restore();
    },
  });
}
