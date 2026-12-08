// Engine paths use a single circular radius. Adapt that subset per context,
// preserving native methods and avoiding a global Canvas prototype patch.
export function ensureCanvasPaths(ctx) {
  if (typeof ctx.roundRect === "function") return { roundRect: "native" };
  ctx.roundRect = function (x, y, w, h, r = 0) {
    if (![x, y, w, h, r].every(Number.isFinite)) return;
    if (r < 0) throw new RangeError("Negative corner radius");
    const left = Math.min(x, x + w),
      top = Math.min(y, y + h),
      width = Math.abs(w),
      height = Math.abs(h),
      radius = Math.min(r, width / 2, height / 2);
    this.moveTo(left + radius, top);
    this.lineTo(left + width - radius, top);
    this.arcTo(left + width, top, left + width, top + radius, radius);
    this.lineTo(left + width, top + height - radius);
    this.arcTo(
      left + width,
      top + height,
      left + width - radius,
      top + height,
      radius,
    );
    this.lineTo(left + radius, top + height);
    this.arcTo(left, top + height, left, top + height - radius, radius);
    this.lineTo(left, top + radius);
    this.arcTo(left, top, left + radius, top, radius);
    this.closePath();
    this.moveTo(x, y);
  };
  return { roundRect: "engine-path" };
}
export function canvasResolution(
  rect,
  dpr = 1,
  { maxRatio = 2, maxPixels = 2_000_000, maxSide = 4096 } = {},
) {
  const { width, height } = rect;
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  )
    return null;
  const ratio = Math.min(
    Math.max(1, Number.isFinite(dpr) ? dpr : 1),
    maxRatio,
    Math.sqrt(maxPixels / (width * height)),
    maxSide / width,
    maxSide / height,
  );
  return {
    width: Math.max(1, Math.floor(width * ratio)),
    height: Math.max(1, Math.floor(height * ratio)),
    ratio,
  };
}

// Assigning either dimension clears pixels and context state, even at the same size.
export function resizeCanvasBuffer(canvas, { width, height }) {
  if (![width, height].every((v) => Number.isInteger(v) && v > 0))
    throw Error("Invalid drawing buffer size");
  let changed = false;
  if (canvas.width !== width) {
    canvas.width = width;
    changed = true;
  }
  if (canvas.height !== height) {
    canvas.height = height;
    changed = true;
  }
  return changed;
}
