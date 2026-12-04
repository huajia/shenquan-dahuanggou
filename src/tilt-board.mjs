const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// A fixed simulation step gives sensor sampling and render rates the same feel.
export class TiltBoard {
  constructor({
    x = -78,
    y = 26,
    vx = 0,
    vy = 0,
    goal = { x: 62, y: -24, r: 23 },
    hazards = [],
    holdMs = 500,
    acceleration = 235,
    damping = 2.3,
    maxGoalSpeed = 22,
    checkpoints = [],
  } = {}) {
    Object.assign(this, {
      x,
      y,
      vx,
      vy,
      goal,
      hazards,
      holdMs,
      acceleration,
      damping,
      maxGoalSpeed,
      checkpoints,
    });
    this.checkpoint = 0;
    this.hold = 0;
    this.accumulator = 0;
    this.bumps = 0;
    this.contacts = new Set();
    this.success = false;
  }
  step(ms, input) {
    if (
      !input?.ready ||
      this.success ||
      !Number.isFinite(input.x) ||
      !Number.isFinite(input.y) ||
      !Number.isFinite(ms)
    )
      return;
    this.accumulator += Math.min(80, Math.max(0, ms));
    while (this.accumulator + 1e-7 >= 1000 / 120) {
      this.accumulator -= 1000 / 120;
      const dt = 1 / 120;
      this.vx =
        (this.vx + clamp(input.x, -1, 1) * this.acceleration * dt) *
        Math.exp(-this.damping * dt);
      this.vy =
        (this.vy + clamp(input.y, -1, 1) * this.acceleration * dt) *
        Math.exp(-this.damping * dt);
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      for (const [axis, min, max] of [
        ["x", -132, 132],
        ["y", -72, 72],
      ])
        if (this[axis] < min || this[axis] > max) {
          this[axis] = clamp(this[axis], min, max);
          this["v" + axis] *= -0.32;
        }
      const touching = new Set();
      for (let i = 0; i < this.hazards.length; i++) {
        const h = this.hazards[i],
          dx = this.x - h.x,
          dy = this.y - h.y,
          d = Math.hypot(dx, dy),
          r = h.r + 12;
        if (d < r) {
          touching.add(i);
          if (!this.contacts.has(i)) this.bumps++;
          const nx = d ? dx / d : 1,
            ny = d ? dy / d : 0;
          this.x = h.x + nx * r;
          this.y = h.y + ny * r;
          const speed = this.vx * nx + this.vy * ny;
          if (speed < 0) {
            this.vx -= 1.35 * speed * nx;
            this.vy -= 1.35 * speed * ny;
          }
        }
      }
      this.contacts = touching;
      const mark = this.checkpoints[this.checkpoint];
      if (mark && Math.hypot(this.x - mark.x, this.y - mark.y) < mark.r - 8)
        this.checkpoint++;
      if (
        this.checkpoint === this.checkpoints.length &&
        Math.hypot(this.x - this.goal.x, this.y - this.goal.y) <
          this.goal.r - 8 &&
        Math.hypot(this.vx, this.vy) < this.maxGoalSpeed
      )
        this.hold += dt * 1000;
      else this.hold = Math.max(0, this.hold - dt * 1600);
      if (this.hold >= this.holdMs) {
        this.success = true;
        this.vx = this.vy = 0;
        break;
      }
    }
  }
  snapshot() {
    return {
      x: this.x,
      y: this.y,
      vx: this.vx,
      vy: this.vy,
      hold: this.hold,
      holdMs: this.holdMs,
      goal: { ...this.goal },
      checkpoint: this.checkpoint,
      checkpoints: this.checkpoints.map((p) => ({ ...p })),
      maxGoalSpeed: this.maxGoalSpeed,
      bumps: this.bumps,
      success: this.success,
    };
  }
}
