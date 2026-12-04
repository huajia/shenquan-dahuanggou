// Artwork coordinates and joint pivots are independent of world scale and facing.
export function compileArticulation(parts) {
  return parts.map(({ id, pivot = [0, 0], shapes }) => ({
    id,
    pivot,
    shapes: shapes.map(({ d, fill, stroke, width = 1, rule = "nonzero" }) => ({
      path: new Path2D(d),
      fill,
      stroke,
      width,
      rule,
    })),
  }));
}

export function paintArticulation(ctx, sprite) {
  const { art, x, y, sx = 1, sy = 1, pose } = sprite;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(sx, sy);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  for (const part of art) {
    ctx.save();
    const motion = pose?.[part.id];
    if (motion) {
      const [dx = 0, dy = 0, angle = 0, scaleX = 1, scaleY = 1] = motion;
      ctx.translate(part.pivot[0] + dx, part.pivot[1] + dy);
      ctx.rotate(angle);
      ctx.scale(scaleX, scaleY);
      ctx.translate(-part.pivot[0], -part.pivot[1]);
    }
    for (const { path, fill, stroke, width, rule } of part.shapes) {
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill(path, rule);
      }
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = width;
        ctx.stroke(path);
      }
    }
    ctx.restore();
  }
  ctx.restore();
}

export function hitArticulation(ctx, sprite, point) {
  const { art, x, y, sx = 1, sy = 1, pose } = sprite;
  if (!sx || !sy) return false;
  const rootX = (point.x - x) / sx,
    rootY = (point.y - y) / sy;
  ctx.save();
  ctx.resetTransform();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  try {
    for (let i = art.length - 1; i >= 0; i--) {
      const part = art[i],
        motion = pose?.[part.id];
      let u = rootX,
        v = rootY;
      if (motion) {
        const [dx = 0, dy = 0, angle = 0, scaleX = 1, scaleY = 1] = motion;
        if (!scaleX || !scaleY) continue;
        const [cx, cy] = part.pivot,
          a = u - cx - dx,
          b = v - cy - dy;
        const cos = Math.cos(angle),
          sin = Math.sin(angle);
        u = cx + (a * cos + b * sin) / scaleX;
        v = cy + (b * cos - a * sin) / scaleY;
      }
      for (const { path, fill, stroke, width, rule } of part.shapes) {
        if (fill && ctx.isPointInPath(path, u, v, rule)) return true;
        if (stroke) {
          ctx.lineWidth = width;
          if (ctx.isPointInStroke(path, u, v)) return true;
        }
      }
    }
    return false;
  } finally {
    ctx.restore();
  }
}
