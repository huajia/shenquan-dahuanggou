// A shared perspective transform for a shallow 3D surface. Coordinates on the
// surface and raised props use the same camera, so shadows cannot slide apart.
export function surfaceProjection({
  x = 195,
  y = 350,
  pitch = 0.78,
  roll = 0,
  focal = 580,
} = {}) {
  const cp = Math.cos(pitch),
    sp = Math.sin(pitch),
    cr = Math.cos(roll),
    sr = Math.sin(roll);
  return (px, py, height = 0) => {
    const yy = py * cp - height * sp,
      depth = -py * sp - height * cp,
      xx = px * cr - yy * sr,
      vertical = px * sr + yy * cr,
      scale = focal / (focal + depth);
    return { x: x + xx * scale, y: y + vertical * scale, scale, depth };
  };
}
export function surfaceCircle(project, x, y, r, height = 0, segments = 28) {
  return Array.from({ length: segments }, (_, i) => {
    const a = (i / segments) * Math.PI * 2;
    return project(x + Math.cos(a) * r, y + Math.sin(a) * r, height);
  });
}
// Local drawing and pointer coordinates share one fixed plane.
export function surfacePlane(options = {}) {
  const settings = {
      x: 195,
      y: 350,
      pitch: 0.78,
      roll: 0,
      focal: 580,
      ...options,
    },
    project = surfaceProjection(settings),
    { x, y, pitch, roll, focal } = settings,
    cp = Math.cos(pitch),
    sp = Math.sin(pitch),
    cr = Math.cos(roll),
    sr = Math.sin(roll);
  return {
    project,
    inverse(point, height = 0) {
      if (![point?.x, point?.y, height].every(Number.isFinite)) return null;
      const dx = point.x - x,
        dy = point.y - y,
        u = dx * cr + dy * sr,
        v = -dx * sr + dy * cr,
        den = focal * cp + v * sp;
      if (Math.abs(den) < 1e-8) return null;
      const py = (v * (focal - height * cp) + focal * height * sp) / den,
        depth = focal - py * sp - height * cp;
      if (depth <= 0) return null;
      return { x: (u * depth) / focal, y: py };
    },
  };
}
