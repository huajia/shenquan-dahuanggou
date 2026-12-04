const clone = (b) => ({ ...b });
// A fixed-step vertical plane displayed through the scene's H2D camera.
export class BallisticCatch {
  constructor({
    items,
    wall = 126,
    gravity = 150,
    basketX = 0,
    basketHalf = 28,
  } = {}) {
    if (
      !Array.isArray(items) ||
      !items.length ||
      !Number.isFinite(wall) ||
      wall <= 0 ||
      !Number.isFinite(gravity) ||
      gravity <= 0
    )
      throw Error("Invalid falling layout");
    this.items = items.map((q, i) => ({
      id: q.id ?? String(i),
      kind: "parcel",
      x: 0,
      y: 210,
      vx: 0,
      vy: 0,
      start: 0,
      half: 11,
      ...q,
      done: false,
      bounces: 0,
      caught: false,
    }));
    if (
      this.items.some(
        (q) =>
          ![q.x, q.y, q.vx, q.vy, q.start, q.half].every(Number.isFinite) ||
          q.start < 0 ||
          q.half <= 0 ||
          Math.abs(q.x) > wall - q.half,
      )
    )
      throw Error("Invalid falling body");
    Object.assign(this, { wall, gravity, basketX, basketHalf });
    this.time = 0;
    this.accumulator = 0;
    this.steps = 0;
    this.moves = 0;
    this.contacts = [];
    this.outcome = null;
    this.reason = null;
    this.closed = false;
    this.landY = 18;
  }
  place(x) {
    if (this.closed || this.outcome !== null || !Number.isFinite(x))
      return false;
    const next = Math.max(-100, Math.min(100, x));
    if (Math.abs(next - this.basketX) > 0.5) this.moves++;
    this.basketX = next;
    return true;
  }
  step(ms) {
    if (this.closed || this.outcome !== null || !Number.isFinite(ms) || ms <= 0)
      return;
    this.accumulator = Math.min(100, this.accumulator + ms);
    const step = 1000 / 120;
    while (this.accumulator + 1e-8 >= step && this.outcome === null) {
      this.accumulator = Math.max(0, this.accumulator - step);
      this.steps++;
      const before = this.time;
      this.time += step;
      for (const q of this.items) {
        if (q.done || this.time <= q.start) continue;
        const dt = (this.time - Math.max(before, q.start)) / 1000,
          old = { x: q.x, y: q.y };
        q.x += q.vx * dt;
        q.y += q.vy * dt - (this.gravity * dt * dt) / 2;
        q.vy -= this.gravity * dt;
        const bound = this.wall - q.half;
        while (Math.abs(q.x) > bound) {
          if (q.x > bound) {
            q.x = 2 * bound - q.x;
            q.vx = -Math.abs(q.vx);
          } else {
            q.x = -2 * bound - q.x;
            q.vx = Math.abs(q.vx);
          }
          q.bounces++;
        }
        if (q.y <= this.landY) {
          const portion = (old.y - this.landY) / (old.y - q.y || 1),
            x = old.x + (q.x - old.x) * Math.max(0, Math.min(1, portion));
          q.x = x;
          q.y = this.landY;
          q.done = true;
          q.caught = Math.abs(x - this.basketX) <= this.basketHalf - q.half;
          const contact = {
            id: q.id,
            kind: q.kind,
            x,
            basket: this.basketX,
            hit: q.caught,
            bounces: q.bounces,
            time: Math.max(before, q.start) + dt * 1000 * portion,
          };
          this.contacts.push(contact);
        }
      }
      const hazard = this.items.find(
          (q) => q.done && q.caught && q.kind !== "parcel",
        ),
        miss = this.items.find(
          (q) => q.done && !q.caught && q.kind === "parcel",
        );
      if (hazard) {
        this.outcome = false;
        this.reason = hazard.kind === "yarn" ? "yarn" : "empty-box";
      } else if (miss) {
        this.outcome = false;
        this.reason = "miss";
      } else if (this.items.every((q) => q.done)) {
        this.outcome = true;
        this.reason = "delivered";
      }
    }
  }
  expire() {
    if (this.closed || this.outcome !== null) return;
    this.outcome = false;
    this.reason = "timeout";
  }
  snapshot() {
    return {
      time: this.time,
      steps: this.steps,
      basketX: this.basketX,
      basketHalf: this.basketHalf,
      landY: this.landY,
      wall: this.wall,
      gravity: this.gravity,
      moves: this.moves,
      items: this.items.map(clone),
      contacts: this.contacts.map(clone),
      wrong: this.outcome === false && this.reason !== "timeout" ? 1 : 0,
      outcome: this.outcome,
      reason: this.reason,
      closed: this.closed,
    };
  }
  dispose() {
    this.closed = true;
  }
}
