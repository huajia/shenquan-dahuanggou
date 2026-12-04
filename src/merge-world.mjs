const fixedMs = 1000 / 120;
export const mergeRadius = (level) => 13 * 2 ** (level / 2);
export const compareMergeScore = (a, b) =>
  a.highest - b.highest || a.merges - b.merges;

// One shared world, independent of camera and viewport. Collision events only
// collect candidates; replacements run after each fixed physics step finishes.
export class MergeWorld {
  constructor(Matter, layout) {
    this.M = Matter;
    this.layout = layout;
    this.engine = Matter.Engine.create({
      enableSleeping: true,
      positionIterations: 8,
      velocityIterations: 8,
    });
    this.engine.gravity.y = 1;
    this.fruits = new Map();
    this.pending = new Map();
    this.effects = [];
    this.next = 0;
    this.time = 0;
    this.accumulator = 0;
    this.merges = 0;
    this.quiet = 0;
    this.dropped = false;
    this.closed = false;
    this.done = false;
    this.lastMerge = -Infinity;
    this.highest = 0;
    this.selected = -1;
    const M = this.M;
    this.add(
      M.Bodies.rectangle(0, 310, 336, 20, { isStatic: true }),
      M.Bodies.rectangle(-166, 140, 12, 340, { isStatic: true }),
      M.Bodies.rectangle(166, 140, 12, 340, { isStatic: true }),
    );
    for (const p of layout.obstacles || [])
      this.add(
        M.Bodies.rectangle(p.x, p.y, p.w, p.h, {
          isStatic: true,
          angle: p.angle || 0,
          friction: 0.08,
          restitution: 0.02,
        }),
      );
    for (const stack of layout.stacks) {
      let y = 300;
      for (let level = stack.chain - 1; level >= 0; level--) {
        y -= mergeRadius(level);
        this.spawn(level, stack.x, y);
        y -= mergeRadius(level);
      }
    }
    this.collision = (e) => {
      for (const p of e.pairs) {
        const a = p.bodyA.mergeFruit,
          b = p.bodyB.mergeFruit;
        if (!a || !b || a === b) continue;
        const x = Math.min(a, b),
          y = Math.max(a, b);
        this.pending.set(x + ":" + y, [x, y]);
      }
    };
    M.Events.on(this.engine, "collisionStart collisionActive", this.collision);
  }
  add(...items) {
    this.M.Composite.add(this.engine.world, items);
  }
  spawn(level, x, y, lineage = false, velocity = null) {
    const body = this.M.Bodies.circle(x, y, mergeRadius(level), {
        restitution: 0.04,
        friction: 0.22,
        frictionAir: 0.015,
        sleepThreshold: 90,
      }),
      f = { id: ++this.next, body, level, lineage };
    body.mergeFruit = f.id;
    this.fruits.set(f.id, f);
    this.add(body);
    if (velocity) this.M.Body.setVelocity(body, velocity);
    this.highest = Math.max(this.highest, level);
    return f;
  }
  drop(slot) {
    if (
      this.closed ||
      this.dropped ||
      !Number.isInteger(slot) ||
      !Number.isFinite(this.layout.slots[slot])
    )
      return false;
    this.dropped = true;
    this.selected = slot;
    this.spawn(0, this.layout.slots[slot], this.layout.dropY ?? 15, true);
    return true;
  }
  step(ms) {
    if (
      this.closed ||
      this.done ||
      !this.dropped ||
      !Number.isFinite(ms) ||
      ms <= 0
    )
      return;
    this.accumulator += Math.min(80, ms);
    while (this.accumulator + 1e-7 >= fixedMs && !this.done) {
      this.accumulator -= fixedMs;
      this.time += fixedMs;
      this.M.Engine.update(this.engine, fixedMs);
      const candidates = [...this.pending.values()].sort(
        (a, b) => a[0] - b[0] || a[1] - b[1],
      );
      this.pending.clear();
      for (const [ai, bi] of candidates) {
        const a = this.fruits.get(ai),
          b = this.fruits.get(bi);
        if (!a || !b || a.level !== b.level || a.level >= 4) continue;
        const mass = a.body.mass + b.body.mass,
          va = this.M.Body.getVelocity(a.body),
          vb = this.M.Body.getVelocity(b.body),
          x =
            (a.body.position.x * a.body.mass +
              b.body.position.x * b.body.mass) /
            mass,
          y =
            (a.body.position.y * a.body.mass +
              b.body.position.y * b.body.mass) /
            mass,
          v = {
            x: (va.x * a.body.mass + vb.x * b.body.mass) / mass,
            y: (va.y * a.body.mass + vb.y * b.body.mass) / mass,
          };
        this.M.Composite.remove(this.engine.world, [a.body, b.body]);
        this.fruits.delete(ai);
        this.fruits.delete(bi);
        const f = this.spawn(a.level + 1, x, y, a.lineage || b.lineage, v);
        this.merges++;
        this.lastMerge = this.time;
        this.effects.push({
          at: this.time,
          x,
          y,
          level: f.level,
          lineage: f.lineage,
        });
        if (this.effects.length > 32) this.effects.shift();
      }
      const still = [...this.fruits.values()].every(
        (f) =>
          this.M.Body.getSpeed(f.body) < 0.12 &&
          this.M.Body.getAngularSpeed(f.body) < 0.12,
      );
      this.quiet = still ? this.quiet + fixedMs : 0;
      if (
        (this.time > 1200 &&
          this.quiet > 500 &&
          this.time - this.lastMerge > 600) ||
        this.time >= 6000
      )
        this.done = true;
    }
  }
  score() {
    return { highest: this.highest, merges: this.merges };
  }
  snapshot() {
    return {
      dropped: this.dropped,
      selected: this.selected,
      time: this.time,
      done: this.done,
      merges: this.merges,
      highest: this.highest,
      score: this.score(),
      bodies: [...this.fruits.values()].map((f) => ({
        id: f.id,
        level: f.level,
        lineage: f.lineage,
        x: f.body.position.x,
        y: f.body.position.y,
        vx: f.body.velocity.x,
        vy: f.body.velocity.y,
        angle: f.body.angle,
        r: mergeRadius(f.level),
      })),
      effects: this.effects.map((e) => ({ ...e })),
      worlds: 1,
      dividers: 0,
    };
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.M.Events.off(
      this.engine,
      "collisionStart collisionActive",
      this.collision,
    );
    this.pending.clear();
    this.fruits.clear();
    this.M.Composite.clear(this.engine.world, false);
    this.M.Engine.clear(this.engine);
  }
}

export function solveMergeSlots(Matter, layout) {
  const results = layout.slots.map((x, slot) => {
    const model = new MergeWorld(Matter, layout);
    try {
      model.drop(slot);
      for (let i = 0; i < 1000 && !model.done; i++) model.step(fixedMs);
      return {
        slot,
        x,
        score: model.score(),
        elapsed: Math.round(model.time),
        done: model.done,
        trace: model.effects.map((e) => ({ ...e })),
        final: model.snapshot().bodies,
      };
    } finally {
      model.dispose();
    }
  });
  const best = results.reduce(
    (a, b) => (compareMergeScore(b.score, a) > 0 ? b.score : a),
    { highest: 0, merges: 0 },
  );
  return {
    results,
    best,
    optimalSlots: results
      .filter((r) => compareMergeScore(r.score, best) === 0)
      .map((r) => r.slot),
  };
}
