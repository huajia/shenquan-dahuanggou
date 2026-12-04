import { segmentDistance, sweptDiscHit } from "./path-geometry.mjs";
const valid = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y);
export class StrokeMask {
  constructor({ patches, brush = 19, pitch = 10, hazards = [] }) {
    if (
      !Array.isArray(patches) ||
      !patches.length ||
      !Number.isFinite(brush) ||
      brush <= 0 ||
      !Number.isFinite(pitch) ||
      pitch <= 0
    )
      throw Error("Invalid scratch mask");
    this.brush = brush;
    this.pitch = pitch;
    this.closed = false;
    this.last = null;
    this.nodes = [];
    this.hazards = hazards.map((h) => {
      if (![h.x, h.y, h.r].every(Number.isFinite) || h.r <= 0)
        throw Error("Invalid scratch hazard");
      return { ...h };
    });
    const ids = new Set();
    this.patches = patches.map((p) => {
      if (
        typeof p.id !== "string" ||
        ids.has(p.id) ||
        ![p.x, p.y, p.rx, p.ry].every(Number.isFinite) ||
        p.rx <= 0 ||
        p.ry <= 0
      )
        throw Error("Invalid scratch patch");
      ids.add(p.id);
      const q = { ...p };
      for (let y = p.y - p.ry; y <= p.y + p.ry; y += pitch)
        for (let x = p.x - p.rx; x <= p.x + p.rx; x += pitch)
          if (((x - p.x) / p.rx) ** 2 + ((y - p.y) / p.ry) ** 2 <= 1)
            this.nodes.push({ patch: p.id, x, y, clean: false });
      return q;
    });
  }
  begin(p) {
    if (this.closed || !valid(p)) return false;
    this.last = { ...p };
    return true;
  }
  stroke(p, allowed) {
    if (this.closed || !this.last || !valid(p))
      return { changed: 0, hazard: null };
    const a = this.last;
    this.last = { ...p };
    const hazard = sweptDiscHit(a, p, this.hazards, this.brush);
    if (hazard) return { changed: 0, hazard: { ...hazard } };
    let changed = 0;
    for (const n of this.nodes)
      if (
        !n.clean &&
        allowed.includes(n.patch) &&
        segmentDistance(n, a, p) <= this.brush
      ) {
        n.clean = true;
        changed++;
      }
    return { changed, hazard: null };
  }
  progress(id) {
    const nodes = this.nodes.filter((n) => n.patch === id);
    return nodes.length
      ? nodes.filter((n) => n.clean).length / nodes.length
      : 0;
  }
  cancel() {
    this.last = null;
  }
  snapshot() {
    return {
      closed: this.closed,
      brush: this.brush,
      pitch: this.pitch,
      last: this.last ? { ...this.last } : null,
      patches: this.patches.map((p) => ({
        ...p,
        progress: this.progress(p.id),
      })),
      nodes: this.nodes.map((n) => ({ ...n })),
    };
  }
  dispose() {
    this.closed = true;
    this.cancel();
  }
}
