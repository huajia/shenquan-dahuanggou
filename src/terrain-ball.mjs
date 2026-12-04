import { segmentDistance } from "./path-geometry.mjs";
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// Rolling stays live when offscreen; only its visual is culled. Sensor gaps
// pause the caller instead of inventing a touch or browser sensor substitute.
export class TerrainBall {
  constructor({
    field,
    x = -102,
    z = 40,
    vx = 0,
    vz = 0,
    goal = { x: 95, z: -38, r: 23 },
    holes = [],
    marks = [],
    holdMs = 450,
    damping = 1.9,
    acceleration = 240,
    gravity = 360,
    maxGoalSpeed = 19,
    radius = 9,
  } = {}) {
    Object.assign(this, {
      field,
      x,
      z,
      vx,
      vz,
      goal,
      holes,
      marks,
      holdMs,
      damping,
      acceleration,
      gravity,
      maxGoalSpeed,
      radius,
    });
    this.time = 0;
    this.accumulator = 0;
    this.hold = 0;
    this.mark = 0;
    this.roll = 0;
    this.bumps = 0;
    this.outcome = null;
    this.fell = null;
  }
  step(ms, input) {
    if (
      this.outcome !== null ||
      !input?.ready ||
      ![ms, input.x, input.y].every(Number.isFinite)
    )
      return;
    this.accumulator += Math.min(80, Math.max(0, ms));
    while (this.accumulator + 1e-7 >= 1000 / 120) {
      this.accumulator -= 1000 / 120;
      const dt = 1 / 120,
        before = { x: this.x, y: this.z },
        surface = this.field.sample(this.x, this.z),
        norm = 1 + surface.dx ** 2 + surface.dz ** 2;
      this.vx =
        (this.vx +
          (clamp(input.x, -1, 1) * this.acceleration -
            (this.gravity * surface.dx) / norm) *
            dt) *
        Math.exp(-this.damping * dt);
      this.vz =
        (this.vz +
          (clamp(input.y, -1, 1) * this.acceleration -
            (this.gravity * surface.dz) / norm) *
            dt) *
        Math.exp(-this.damping * dt);
      this.x += this.vx * dt;
      this.z += this.vz * dt;
      for (const [axis, min, max] of [
        [
          "x",
          this.field.x + this.radius,
          this.field.x + this.field.width - this.radius,
        ],
        [
          "z",
          this.field.z + this.radius,
          this.field.z + this.field.depth - this.radius,
        ],
      ])
        if (this[axis] < min || this[axis] > max) {
          this[axis] = clamp(this[axis], min, max);
          this[axis === "x" ? "vx" : "vz"] *= -0.25;
          this.bumps++;
        }
      this.roll +=
        Math.hypot(this.x - before.x, this.z - before.y) / this.radius;
      this.time += dt * 1000;
      const after = { x: this.x, y: this.z };
      for (const hole of this.holes)
        if (
          segmentDistance({ x: hole.x, y: hole.z }, before, after) <
          hole.r - this.radius * 0.35
        ) {
          this.fell = { ...hole };
          this.outcome = false;
          return;
        }
      const mark = this.marks[this.mark];
      if (mark && Math.hypot(this.x - mark.x, this.z - mark.z) < mark.r)
        this.mark++;
      const inside =
        Math.hypot(this.x - this.goal.x, this.z - this.goal.z) <
        this.goal.r - this.radius * 0.5;
      if (
        this.mark === this.marks.length &&
        inside &&
        Math.hypot(this.vx, this.vz) < this.maxGoalSpeed
      )
        this.hold += dt * 1000;
      else this.hold = Math.max(0, this.hold - dt * 1600);
      if (this.hold >= this.holdMs) {
        this.outcome = true;
        this.vx = this.vz = 0;
        return;
      }
    }
  }
  snapshot() {
    return {
      x: this.x,
      z: this.z,
      vx: this.vx,
      vz: this.vz,
      time: this.time,
      roll: this.roll,
      height: this.field.sample(this.x, this.z).height,
      normal: this.field.sample(this.x, this.z).normal,
      hold: this.hold,
      holdMs: this.holdMs,
      mark: this.mark,
      marks: this.marks.map((q) => ({ ...q })),
      goal: { ...this.goal },
      holes: this.holes.map((q) => ({ ...q })),
      bumps: this.bumps,
      fell: this.fell ? { ...this.fell } : null,
      outcome: this.outcome,
    };
  }
}
