// Plans only: no second rendering loop, DOM skin or compulsory quality setting.
const finitePositive = (v) => Number.isFinite(v) && v > 0;
const validRect = (r) =>
  r &&
  [r.x, r.y].every(Number.isFinite) &&
  [r.width, r.height].every(finitePositive);
const overlap = (a, b) =>
  a.x + a.width > b.x &&
  a.x < b.x + b.width &&
  a.y + a.height > b.y &&
  a.y < b.y + b.height;
export function viewCachePlan(
  { view, scale = 1, dpr = 1, version, margin = 128, maxPixels = 2_000_000 },
  previous,
) {
  if (
    !validRect(view) ||
    ![scale, dpr, maxPixels].every(finitePositive) ||
    !Number.isFinite(margin) ||
    margin < 0
  )
    throw Error("Invalid viewport cache configuration");
  const width = view.width * scale,
    height = view.height * scale,
    cw = width + 2 * margin,
    ch = height + 2 * margin,
    ratio = Math.min(dpr, Math.sqrt(maxPixels / (cw * ch)));
  const valid =
    previous &&
    previous.version === version &&
    previous.ratio === ratio &&
    previous.scale === scale &&
    previous.width === width &&
    previous.height === height;
  const left = (view.x - (previous?.x ?? 0)) * scale,
    top = (view.y - (previous?.y ?? 0)) * scale;
  if (
    valid &&
    left >= 0 &&
    top >= 0 &&
    left + width <= previous.cacheWidth &&
    top + height <= previous.cacheHeight
  )
    return { ...previous, repaint: false, left, top };
  const pixelWidth = Math.max(1, Math.floor(cw * ratio)),
    pixelHeight = Math.max(1, Math.floor(ch * ratio));
  const x = Math.floor((view.x * scale - margin) * ratio) / ratio / scale,
    y = Math.floor((view.y * scale - margin) * ratio) / ratio / scale;
  return {
    version,
    ratio,
    scale,
    width,
    height,
    x,
    y,
    pixelWidth,
    pixelHeight,
    cacheWidth: pixelWidth / ratio,
    cacheHeight: pixelHeight / ratio,
    left: (view.x - x) * scale,
    top: (view.y - y) * scale,
    repaint: true,
    bytes: pixelWidth * pixelHeight * 4,
  };
}
export class ScrollMemory {
  constructor({ capacity = 16 } = {}) {
    if (!Number.isInteger(capacity) || capacity < 1)
      throw Error("Invalid scroll cache capacity");
    this.capacity = capacity;
    this.entries = new Map();
  }
  capture(key, element) {
    if (
      key === undefined ||
      ![element?.scrollTop, element?.scrollLeft].every(Number.isFinite)
    )
      throw Error("Invalid scroll state");
    this.entries.delete(key);
    this.entries.set(key, { top: element.scrollTop, left: element.scrollLeft });
    while (this.entries.size > this.capacity)
      this.entries.delete(this.entries.keys().next().value);
  }
  restore(key, element) {
    const p = this.entries.get(key);
    if (!p) return false;
    this.entries.delete(key);
    this.entries.set(key, p);
    element.scrollTop = Math.min(
      Math.max(0, element.scrollHeight - element.clientHeight),
      Math.max(0, p.top),
    );
    element.scrollLeft = Math.min(
      Math.max(0, element.scrollWidth - element.clientWidth),
      Math.max(0, p.left),
    );
    return true;
  }
  invalidate(key) {
    this.entries.delete(key);
  }
  clear() {
    this.entries.clear();
  }
}
export class ViewWorkPlanner {
  constructor({
    levels = [
      { maxDistance: 400, id: "near" },
      { maxDistance: 1000, id: "far" },
      { maxDistance: Infinity, id: "billboard" },
    ],
    hysteresis = 0.12,
    prefetchMargin = 160,
  } = {}) {
    if (
      !levels.length ||
      levels.some(
        (v, i) =>
          !v.id ||
          !(v.maxDistance > 0) ||
          (i && v.maxDistance <= levels[i - 1].maxDistance),
      ) ||
      !Number.isFinite(hysteresis) ||
      hysteresis < 0 ||
      hysteresis >= 1 ||
      !Number.isFinite(prefetchMargin) ||
      prefetchMargin < 0
    )
      throw Error("Invalid view work configuration");
    this.levels = levels.map((x) => ({ ...x }));
    this.hysteresis = hysteresis;
    this.prefetchMargin = prefetchMargin;
    this.previous = new Map();
  }
  plan(
    objects,
    {
      view,
      camera = { x: view?.x + view?.width / 2, y: view?.y + view?.height / 2 },
      anticipate = { x: 0, y: 0 },
    } = {},
  ) {
    if (
      !validRect(view) ||
      ![camera.x, camera.y, anticipate.x, anticipate.y].every(Number.isFinite)
    )
      throw Error("Invalid camera view");
    const p = this.prefetchMargin,
      extended = {
        x: view.x - p + Math.min(0, anticipate.x),
        y: view.y - p + Math.min(0, anticipate.y),
        width: view.width + 2 * p + Math.abs(anticipate.x),
        height: view.height + 2 * p + Math.abs(anticipate.y),
      },
      alive = new Set(),
      seen = new Set();
    const rows = [];
    for (const o of objects) {
      if (o.id === undefined || seen.has(o.id) || !validRect(o.bounds))
        throw Error("Object IDs and bounds required");
      seen.add(o.id);
      const visible = o.visible !== false && overlap(o.bounds, view),
        prefetch = visible || overlap(o.bounds, extended);
      let lod = null;
      if (prefetch) {
        const d =
          o.distance ??
          Math.hypot(
            o.bounds.x + o.bounds.width / 2 - camera.x,
            o.bounds.y + o.bounds.height / 2 - camera.y,
          );
        if (!Number.isFinite(d) || d < 0)
          throw Error("Invalid object distance");
        let index = this.levels.findIndex((l) => d <= l.maxDistance);
        if (index < 0) index = this.levels.length - 1;
        const old = this.previous.get(o.id);
        if (
          old !== undefined &&
          index > old &&
          d <= this.levels[old].maxDistance * (1 + this.hysteresis)
        )
          index = old;
        else if (
          old !== undefined &&
          index < old &&
          d >= this.levels[old - 1].maxDistance * (1 - this.hysteresis)
        )
          index = old;
        this.previous.set(o.id, index);
        alive.add(o.id);
        lod = this.levels[index].id;
      }
      rows.push({ id: o.id, draw: visible, prefetch, lod });
    }
    for (const id of this.previous.keys())
      if (!alive.has(id)) this.previous.delete(id);
    return rows;
  }
  clear() {
    this.previous.clear();
  }
}
