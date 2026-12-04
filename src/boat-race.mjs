const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export class BoatRace {
  constructor({
    goal = 84,
    rivalLead = 16,
    rivalSpeed = 8.5,
    obstacles = [],
    currents = [],
    gates = [],
  } = {}) {
    Object.assign(this, { goal, rivalLead, rivalSpeed });
    this.obstacles = obstacles.map((o) => ({ ...o, passed: false }));
    this.currents = currents.map((o) => ({ ...o, used: false }));
    this.gates = gates.map((o) => ({ ...o, passed: false }));
    this.distance = 0;
    this.time = 0;
    this.x = 0;
    this.targetX = 0;
    this.speed = 8;
    this.sail = 0;
    this.slowMs = 0;
    this.bumps = 0;
    this.boosts = 0;
    this.outcome = null;
    this.reason = "";
    this.accumulator = 0;
  }
  steer(x) {
    if (Number.isFinite(x)) this.targetX = clamp(x, -0.86, 0.86);
  }
  step(ms, { wind = 0, ready = true } = {}) {
    if (!ready || this.outcome !== null) return;
    this.accumulator += clamp(ms, 0, 80);
    while (this.accumulator + 1e-7 >= 1000 / 120) {
      this.accumulator -= 1000 / 120;
      const dt = 1 / 120,
        previous = this.distance;
      this.time += dt;
      this.x += (this.targetX - this.x) * (1 - Math.exp(-7 * dt));
      this.sail = clamp(
        this.sail + clamp(wind, 0, 1) * dt * 1.8 - dt * 0.62,
        0,
        1,
      );
      this.slowMs = Math.max(0, this.slowMs - dt * 1000);
      const current = this.currents.some(
        (c) =>
          Math.abs(c.distance - this.distance) < 7 &&
          Math.abs(c.x - this.x) < 0.3,
      );
      if (current) {
        for (const c of this.currents)
          if (
            !c.used &&
            Math.abs(c.distance - this.distance) < 7 &&
            Math.abs(c.x - this.x) < 0.3
          ) {
            c.used = true;
            this.boosts++;
          }
      }
      const target =
        (8 + this.sail * 10 + (current ? 4 : 0)) * (this.slowMs > 0 ? 0.44 : 1);
      this.speed += (target - this.speed) * (1 - Math.exp(-3.5 * dt));
      this.distance += this.speed * dt;
      for (const o of this.obstacles)
        if (
          !o.passed &&
          previous <= o.distance &&
          this.distance >= o.distance
        ) {
          o.passed = true;
          if (Math.abs(this.x - o.x) < (o.r ?? 0.52)) {
            this.bumps++;
            this.slowMs = 800;
            this.sail *= 0.45;
          }
        }
      for (const g of this.gates)
        if (
          !g.passed &&
          previous <= g.distance &&
          this.distance >= g.distance
        ) {
          g.passed = true;
          if (Math.abs(this.x - g.x) > g.width) {
            this.bumps++;
            this.slowMs = 1000;
            this.sail *= 0.4;
          }
        }
      const rival = this.rivalLead + this.time * this.rivalSpeed;
      if (this.bumps >= 3) {
        this.outcome = false;
        this.reason = "crash";
      } else if (this.distance >= this.goal) {
        this.outcome = true;
        this.reason = "finish";
      } else if (rival >= this.goal) {
        this.outcome = false;
        this.reason = "rival";
      }
      if (this.outcome !== null) break;
    }
  }
  snapshot() {
    return {
      x: this.x,
      targetX: this.targetX,
      distance: this.distance,
      goal: this.goal,
      rivalDistance: this.rivalLead + this.time * this.rivalSpeed,
      speed: this.speed,
      sail: this.sail,
      time: this.time,
      bumps: this.bumps,
      boosts: this.boosts,
      outcome: this.outcome,
      reason: this.reason,
      obstacles: this.obstacles.map((x) => ({ ...x })),
      currents: this.currents.map((x) => ({ ...x })),
      gates: this.gates.map((x) => ({ ...x })),
    };
  }
}
