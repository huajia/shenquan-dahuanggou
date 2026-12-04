// Shape-aware material lighting: light is evaluated inside each drawn surface,
// never as a screen tint. Paths, clips, hit coordinates and text stay intact.
const colors = new Map();
function rgba(value) {
  if (typeof value !== "string") return null;
  if (colors.has(value)) return colors.get(value);
  let result = null,
    m;
  if ((m = /^#([\da-f]{3,8})$/i.exec(value))) {
    let s = m[1];
    if (s.length === 3 || s.length === 4) s = [...s].map((x) => x + x).join("");
    if (s.length === 6 || s.length === 8)
      result = [
        parseInt(s.slice(0, 2), 16),
        parseInt(s.slice(2, 4), 16),
        parseInt(s.slice(4, 6), 16),
        s.length === 8 ? parseInt(s.slice(6), 16) / 255 : 1,
      ];
  } else if (
    (m =
      /^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i.exec(
        value,
      ))
  )
    result = [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
  if (colors.size > 512) colors.clear();
  colors.set(value, result);
  return result;
}
const mix = (a, b, t, alpha) =>
  "rgba(" +
  a.map((v, i) => Math.round(v * (1 - t) + b[i] * t)).join(",") +
  "," +
  alpha +
  ")";
function material(c, style, b, stats) {
  const color = rgba(style);
  if (
    !color ||
    color[3] < 0.75 ||
    !b ||
    !Number.isFinite(b.left + b.right + b.top + b.bottom)
  )
    return null;
  const w = b.right - b.left,
    h = b.bottom - b.top;
  if (
    w < 8 ||
    h < 8 ||
    w * h < 100 ||
    color.slice(0, 3).reduce((n, v) => n + v, 0) / 3 < 100
  )
    return null;
  const g = c.createLinearGradient(
      b.left,
      b.top,
      b.right * 0.34 + b.left * 0.66,
      b.bottom,
    ),
    base = color.slice(0, 3),
    alpha = color[3];
  g.addColorStop(0, mix(base, [255, 246, 225], 0.26, alpha));
  g.addColorStop(0.45, mix(base, base, 0, alpha));
  g.addColorStop(1, mix(base, [125, 110, 121], 0.22, alpha));
  stats.surfaces++;
  return g;
}
export function withSceneMaterials(
  c,
  draw,
  { height = 640, width = 390, backdrop = null } = {},
) {
  const stats = {
    surfaces: 0,
    existingLitSurfaces: 0,
    mode: "per-surface-light",
    textFilteredSeparately: true,
  };
  if (typeof c.createLinearGradient !== "function")
    return { value: draw(), stats };
  const originals = {},
    bounds = {
      left: Infinity,
      right: -Infinity,
      top: Infinity,
      bottom: -Infinity,
    };
  let hasPath = false,
    backdropPainted = false,
    decorating = false;
  const reset = () => {
    bounds.left = bounds.top = Infinity;
    bounds.right = bounds.bottom = -Infinity;
    hasPath = false;
  };
  const point = (x, y) => {
    if (!Number.isFinite(x + y)) return;
    hasPath = true;
    bounds.left = Math.min(bounds.left, x);
    bounds.right = Math.max(bounds.right, x);
    bounds.top = Math.min(bounds.top, y);
    bounds.bottom = Math.max(bounds.bottom, y);
  };
  const rect = (x, y, w, h) => {
    point(x, y);
    point(x + w, y + h);
  };
  const wrap = (key, fn) => {
    if (typeof c[key] !== "function") return;
    const own = Object.hasOwn(c, key),
      original = c[key];
    originals[key] = { own, original };
    c[key] = function (...args) {
      return fn.call(this, original, args);
    };
  };
  const pathMethods = {
    beginPath() {
      reset();
    },
    moveTo: (a) => point(a[0], a[1]),
    lineTo: (a) => point(a[0], a[1]),
    quadraticCurveTo: (a) => {
      point(a[0], a[1]);
      point(a[2], a[3]);
    },
    bezierCurveTo: (a) => {
      for (let i = 0; i < 6; i += 2) point(a[i], a[i + 1]);
    },
    rect: (a) => rect(...a),
    roundRect: (a) => rect(...a),
    arc: (a) => rect(a[0] - a[2], a[1] - a[2], a[2] * 2, a[2] * 2),
    ellipse: (a) => {
      const [x, y, rx, ry, angle] = a,
        ex = Math.hypot(rx * Math.cos(angle), ry * Math.sin(angle)),
        ey = Math.hypot(rx * Math.sin(angle), ry * Math.cos(angle));
      rect(x - ex, y - ey, ex * 2, ey * 2);
    },
  };
  for (const [key, track] of Object.entries(pathMethods))
    wrap(key, function (original, args) {
      track(args);
      return original.apply(this, args);
    });
  wrap("fill", function (original, args) {
    const prior = this.fillStyle;
    if (typeof prior !== "string") stats.existingLitSurfaces++;
    const explicitPath = args[0] && typeof args[0] === "object";
    const paint =
      !explicitPath && hasPath ? material(this, prior, bounds, stats) : null;
    if (!paint) return original.apply(this, args);
    this.fillStyle = paint;
    try {
      return original.apply(this, args);
    } finally {
      this.fillStyle = prior;
    }
  });
  wrap("fillRect", function (original, args) {
    const [x, y, w, h] = args,
      prior = this.fillStyle,
      b = {
        left: Math.min(x, x + w),
        right: Math.max(x, x + w),
        top: Math.min(y, y + h),
        bottom: Math.max(y, y + h),
      },
      paint = material(this, prior, b, stats);
    if (paint) this.fillStyle = paint;
    let result;
    try {
      result = original.apply(this, args);
    } finally {
      this.fillStyle = prior;
    }
    if (
      backdrop &&
      !backdropPainted &&
      !decorating &&
      y <= 0 &&
      x <= 0 &&
      w >= width &&
      h >= height
    ) {
      backdropPainted = true;
      decorating = true;
      try {
        backdrop(this);
      } finally {
        decorating = false;
      }
      reset();
      stats.backdrop = true;
    }
    return result;
  });
  try {
    return { value: draw(), stats };
  } finally {
    for (const [key, v] of Object.entries(originals))
      if (v.own) c[key] = v.original;
      else delete c[key];
  }
}
