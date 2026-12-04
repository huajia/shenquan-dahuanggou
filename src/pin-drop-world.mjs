import { PhysicsRelations } from "./physics-relations.mjs";
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
// A release removes a real constraint. Delivery depends on contact, location
// and low speed; there is no winning handle number in the runtime rules.
export class PinDropWorld {
  constructor(M, layout) {
    this.M = M;
    this.layout = layout;
    this.physics = new PhysicsRelations(M, { hz: 120 });
    this.physics.engine.positionIterations = 10;
    this.physics.engine.velocityIterations = 10;
    this.physics.engine.constraintIterations = 6;
    this.physics.engine.gravity.y = 1;
    this.basket = { ...layout.basket };
    this.time = 0;
    this.hold = 0;
    this.contact = false;
    this.stuck = 0;
    this.reason = null;
    this.outcome = null;
    this.closed = false;
    this.released = null;
    this.basketMoves = 0;
    this.path = [];
    this.bodies = new Map();
    this.ball = M.Bodies.circle(layout.ball.x, layout.ball.y, 18, {
      frictionAir: 0.025,
      friction: 0.12,
      restitution: 0.16,
      ...layout.ball,
    });
    this.bodies.set("ball", this.ball);
    this.physics.add(this.ball);
    for (const w of layout.weights || []) {
      const body = M.Bodies.circle(w.x, w.y, 12, {
        frictionAir: 0.04,
        restitution: 0.1,
      });
      this.bodies.set(w.id, body);
      this.physics.add(body);
    }
    for (const p of layout.pins)
      this.physics.pin(p.id, this.bodies.get(p.body), { x: p.x, y: p.y });
    const wallH = this.basket.wallHeight ?? 65;
    this.basketBodies = [
      M.Bodies.rectangle(this.basket.x, this.basket.y, 86, 10, {
        isStatic: true,
        friction: 0.7,
      }),
      M.Bodies.rectangle(
        this.basket.x - 45,
        this.basket.y - wallH / 2 + 4,
        10,
        wallH,
        { isStatic: true },
      ),
      M.Bodies.rectangle(
        this.basket.x + 45,
        this.basket.y - wallH / 2 + 4,
        10,
        wallH,
        { isStatic: true },
      ),
    ];
    this.physics.add(...this.basketBodies);
    this.ramps = (layout.ramps || []).map((p) => ({
      ...p,
      body: M.Bodies.rectangle(p.x, p.y, p.w, p.h, {
        isStatic: true,
        angle: p.angle || 0,
        restitution: p.restitution ?? 0.25,
        friction: 0.08,
      }),
    }));
    this.physics.add(...this.ramps.map((p) => p.body));
  }
  moveBasket(x) {
    if (
      this.closed ||
      this.released !== null ||
      !this.layout.movableBasket ||
      !Number.isFinite(x)
    )
      return false;
    const next = clamp(x, -110, 110),
      dx = next - this.basket.x;
    if (Math.abs(dx) < 0.5) return false;
    for (const b of this.basketBodies)
      this.M.Body.setPosition(b, { x: b.position.x + dx, y: b.position.y });
    this.basket.x = next;
    this.basketMoves++;
    return true;
  }
  release(id) {
    if (this.closed || this.released !== null || this.outcome !== null)
      return false;
    if (!this.physics.release(id)) return false;
    this.released = id;
    return true;
  }
  step(dt) {
    if (this.closed || this.outcome !== null || this.released === null) return;
    this.physics.step(dt, (ms) => {
      this.time += ms;
      const p = this.ball.position,
        v = this.ball.velocity,
        inBowl =
          Math.abs(p.x - this.basket.x) < 23 &&
          p.y > this.basket.y - 60 &&
          p.y < this.basket.y - 12,
        slow = Math.hypot(v.x, v.y) < 0.75;
      this.contact = !!this.M.Collision.collides(
        this.ball,
        this.basketBodies[0],
      );
      this.hold = inBowl && slow && this.contact ? this.hold + ms : 0;
      if (this.physics.steps % 12 === 0)
        this.path.push({ t: Math.round(this.time), x: p.x, y: p.y });
      this.stuck =
        this.time > 1800 && !inBowl && Math.hypot(v.x, v.y) < 0.1
          ? this.stuck + ms
          : 0;
      if (this.hold >= 300) {
        this.outcome = true;
        this.reason = "delivered";
      } else if (
        p.y > 340 ||
        Math.abs(p.x) > 400 ||
        this.time >= 7800 ||
        this.stuck >= 600
      ) {
        this.outcome = false;
        this.reason =
          this.stuck >= 600
            ? "stalled"
            : p.y > 340 || Math.abs(p.x) > 400
              ? "missed"
              : "late";
      }
      return this.outcome === null;
    });
  }
  snapshot() {
    return {
      ball: {
        x: this.ball.position.x,
        y: this.ball.position.y,
        vx: this.ball.velocity.x,
        vy: this.ball.velocity.y,
        radius: 18,
      },
      basket: { ...this.basket },
      basketMoves: this.basketMoves,
      released: this.released,
      hold: this.hold,
      contact: this.contact,
      time: this.time,
      reason: this.reason,
      steps: this.physics.steps,
      outcome: this.outcome,
      closed: this.closed,
      pins: this.layout.pins.map((p) => ({
        ...p,
        active: this.physics.relations.has(p.id),
        end: {
          x: this.bodies.get(p.body).position.x,
          y: this.bodies.get(p.body).position.y,
        },
      })),
      weights: [...this.bodies]
        .filter(([id]) => id !== "ball")
        .map(([id, b]) => ({ id, x: b.position.x, y: b.position.y })),
      ramps: this.ramps.map(({ body, ...p }) => p),
    };
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.physics.dispose();
  }
}
export function witnessPinChoices(M, layout) {
  return layout.pins.map((p) => {
    const world = new PinDropWorld(M, layout);
    if (layout.movableBasket) world.moveBasket(layout.ball.x);
    world.release(p.id);
    for (let i = 0; i < 1000 && world.outcome === null; i++)
      world.step(1000 / 120);
    const result = {
      pin: p.id,
      ...world.snapshot(),
      path: world.path.map((p) => ({ ...p })),
    };
    world.dispose();
    return result;
  });
}
