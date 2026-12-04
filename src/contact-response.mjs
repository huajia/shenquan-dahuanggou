const lifetimes = { accept: 260, reject: 380, complete: 440 };
// Small local impulses on actual actors, sampled by the scene clock.
// Responses never advance physics, award points, own timers or draw an overlay.
export class ContactResponse {
  constructor({ capacity = 24 } = {}) {
    this.capacity = Math.max(1, Math.min(64, capacity));
    this.time = 0;
    this.items = new Map();
    this.counts = { accept: 0, reject: 0, complete: 0 };
  }
  trigger(key, kind) {
    if (!(kind in lifetimes) || typeof key !== "string" || !key) return false;
    this.counts[kind]++;
    if (this.items.has(key)) this.items.delete(key);
    this.items.set(key, { kind, at: this.time, duration: lifetimes[kind] });
    while (this.items.size > this.capacity)
      this.items.delete(this.items.keys().next().value);
    return true;
  }
  update(dt) {
    if (!Number.isFinite(dt) || dt < 0) return;
    this.time += dt;
    for (const [key, r] of this.items)
      if (this.time - r.at >= r.duration) this.items.delete(key);
  }
  sample(key) {
    const r = this.items.get(key);
    if (!r)
      return {
        x: 0,
        y: 0,
        scaleX: 1,
        scaleY: 1,
        active: false,
        kind: null,
        progress: 1,
      };
    const u = Math.max(0, Math.min(1, (this.time - r.at) / r.duration)),
      wave = Math.sin(u * Math.PI),
      settle = (1 - u) ** 2;
    return {
      active: true,
      kind: r.kind,
      progress: u,
      x: r.kind === "reject" ? Math.sin(u * Math.PI * 6) * 5 * settle : 0,
      y: r.kind === "complete" ? -5 * wave : 0,
      scaleX:
        1 +
        (r.kind === "accept" ? 0.035 : r.kind === "complete" ? 0.055 : 0) *
          wave,
      scaleY:
        1 -
        (r.kind === "accept" ? 0.06 : r.kind === "complete" ? 0.04 : 0) * wave,
    };
  }
  snapshot() {
    return {
      time: this.time,
      active: this.items.size,
      capacity: this.capacity,
      counts: { ...this.counts },
    };
  }
  clear() {
    this.items.clear();
  }
}
