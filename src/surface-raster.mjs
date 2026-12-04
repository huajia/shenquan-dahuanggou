import { withTextFilter } from "./text-filter.mjs";
// CPU-side artwork baking; these canvases are never attached to the DOM or
// animated as browser layers. Only the stage canvas presents the final frame.
// Opaque backing + alpha decals must be composited before triangle clipping.
export class SurfaceRasterCache {
  constructor({
    createCanvas,
    maxBytes = 4 * 1024 * 1024,
    maxEntries = 16,
  } = {}) {
    if (
      !Number.isFinite(maxBytes) ||
      maxBytes < 4 ||
      !Number.isInteger(maxEntries) ||
      maxEntries < 0
    )
      throw Error("Invalid cache budget");
    this.createCanvas =
      createCanvas ?? (() => document.createElement("canvas"));
    this.maxBytes = Math.floor(maxBytes);
    this.maxEntries = maxEntries;
    this.entries = new Map();
    this.scratch = null;
    this.bytes = 0;
    this.closed = false;
    this.stats = { paints: 0, hits: 0, evictions: 0 };
  }
  get totalBytes() {
    return this.bytes + (this.scratch?.bytes ?? 0);
  }
  release(entry) {
    if (entry) entry.canvas.width = entry.canvas.height = 1;
  }
  invalidate(key) {
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.entries.delete(key);
    this.bytes -= entry.bytes;
    this.release(entry);
    return true;
  }
  raster({
    width,
    height,
    ratio = 1,
    paint,
    key,
    version = 0,
    time = 0,
    maxAgeMs = Infinity,
  }) {
    if (this.closed) throw Error("Surface cache disposed");
    if (
      ![width, height, ratio].every(Number.isFinite) ||
      width <= 0 ||
      height <= 0 ||
      ratio <= 0 ||
      typeof paint !== "function"
    )
      throw Error("Invalid surface artwork");
    const scale = Math.min(
        2,
        ratio,
        1024 / width,
        1024 / height,
        Math.sqrt(this.maxBytes / (4 * width * height)),
      ),
      w = Math.max(
        1,
        Math.min(Math.floor(this.maxBytes / 4), Math.floor(width * scale)),
      ),
      h = Math.max(
        1,
        Math.min(
          Math.floor(this.maxBytes / (4 * w)),
          Math.floor(height * scale),
        ),
      ),
      bytes = w * h * 4;
    let entry = key ? this.entries.get(key) : this.scratch;
    if (
      key &&
      entry &&
      entry.version === version &&
      entry.width === w &&
      entry.height === h &&
      time >= entry.time &&
      time - entry.time < maxAgeMs
    ) {
      this.entries.delete(key);
      this.entries.set(key, entry);
      this.stats.hits++;
      return entry.canvas;
    }
    const cacheable = !!key && bytes <= this.maxBytes && this.maxEntries > 0;
    if (!cacheable) entry = this.scratch;
    if (!entry) entry = { canvas: this.createCanvas(), bytes: 0 };
    if (cacheable && this.entries.has(key)) {
      this.bytes -= entry.bytes;
      this.entries.delete(key);
    }
    if (cacheable && this.scratch && this.totalBytes + bytes > this.maxBytes) {
      this.release(this.scratch);
      this.scratch = null;
    }
    const extra = cacheable ? bytes : bytes - (this.scratch?.bytes ?? 0);
    while (
      this.entries.size &&
      (this.totalBytes + extra > this.maxBytes ||
        (cacheable && this.entries.size >= this.maxEntries))
    ) {
      this.invalidate(this.entries.keys().next().value);
      this.stats.evictions++;
    }
    const canvas = entry.canvas;
    canvas.width = canvas.height = 1;
    canvas.width = w;
    canvas.height = h;
    try {
      const c = canvas.getContext("2d");
      if (!c) throw Error("Surface artwork could not be prepared");
      c.setTransform(w / width, 0, 0, h / height, 0, 0);
      paint(c, width, height);
      this.stats.paints++;
    } catch (error) {
      this.release(entry);
      if (this.scratch === entry) this.scratch = null;
      throw error;
    }
    Object.assign(entry, { width: w, height: h, version, bytes, time });
    if (cacheable) {
      this.entries.set(key, entry);
      this.bytes += bytes;
    } else this.scratch = entry;
    return canvas;
  }
  dispose() {
    for (const e of this.entries.values()) this.release(e);
    this.release(this.scratch);
    this.entries.clear();
    this.scratch = null;
    this.bytes = 0;
    this.closed = true;
  }
}
const caches = new WeakMap();
export function surfaceRaster(stage, options) {
  let cache = caches.get(stage);
  if (!cache) {
    cache = new SurfaceRasterCache();
    caches.set(stage, cache);
  }
  return cache.raster({
    ...options,
    paint: (c, w, h) =>
      withTextFilter(c, stage.textFilter, () => options.paint(c, w, h)),
    ratio: stage.ratio ?? globalThis.devicePixelRatio ?? 1,
  });
}
export function surfaceRasterStats(stage) {
  const cache = caches.get(stage);
  return cache
    ? {
        ...cache.stats,
        bytes: cache.totalBytes,
        budget: cache.maxBytes,
        entries: cache.entries.size,
      }
    : null;
}
export function releaseSurfaceRasters(stage) {
  caches.get(stage)?.dispose();
  caches.delete(stage);
}
