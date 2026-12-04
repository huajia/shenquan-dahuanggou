// One physical world per scene. Rendering never writes physics coordinates.
export class PhysicsRelations {
  constructor(Matter, { hz = 60, maxFrameMs = 100 } = {}) {
    if (
      !Number.isFinite(hz) ||
      hz < 30 ||
      hz > 240 ||
      !Number.isFinite(maxFrameMs) ||
      maxFrameMs < 1000 / hz
    )
      throw Error("Invalid physics step");
    this.M = Matter;
    this.engine = Matter.Engine.create({ enableSleeping: true });
    this.accumulator = 0;
    this.steps = 0;
    this.stepMs = 1000 / hz;
    this.maxFrameMs = maxFrameMs;
    this.closed = false;
    this.relations = new Map();
  }
  add(...items) {
    if (this.closed) return null;
    this.M.Composite.add(this.engine.world, items);
    return items[0];
  }
  pin(id, body, point) {
    if (this.closed) return null;
    if (
      this.relations.has(id) ||
      !body?.position ||
      !Number.isFinite(point?.x) ||
      !Number.isFinite(point?.y)
    )
      throw Error("Invalid or duplicate relation");
    const joint = this.M.Constraint.create({
      bodyB: body,
      pointA: { ...point },
      length: Math.hypot(body.position.x - point.x, body.position.y - point.y),
      stiffness: 0.88,
      damping: 0.08,
    });
    this.add(joint);
    this.relations.set(id, joint);
    return joint;
  }
  release(id) {
    if (this.closed) return false;
    const relation = this.relations.get(id);
    if (!relation) return false;
    this.M.Composite.remove(this.engine.world, relation);
    this.relations.delete(id);
    return true;
  }
  step(dt, afterStep) {
    if (this.closed || !Number.isFinite(dt) || dt <= 0) return;
    this.accumulator = Math.min(this.accumulator + dt, this.maxFrameMs);
    while (!this.closed && this.accumulator + 1e-8 >= this.stepMs) {
      this.M.Engine.update(this.engine, this.stepMs);
      this.accumulator = Math.max(0, this.accumulator - this.stepMs);
      this.steps++;
      if (afterStep?.(this.stepMs) === false) break;
    }
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.relations.clear();
    this.M.Composite.clear(this.engine.world, false);
    this.M.Engine.clear(this.engine);
  }
}
