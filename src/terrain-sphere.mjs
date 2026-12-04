const STEP = 1 / 120,
  EPS = 1e-8,
  SKIN = 1e-5;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => a.map((x, i) => x - b[i]);
const at = (a, b, t) => a.map((x, i) => x + b[i] * t);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

function triangle(a, b, c) {
  const ab = sub(b, a),
    ac = sub(c, a),
    [x, y, z] = [
      ab[2] * ac[1] - ab[1] * ac[2],
      ab[0] * ac[2] - ab[2] * ac[0],
      ab[1] * ac[0] - ab[0] * ac[1],
    ];
  const length = Math.hypot(x, y, z),
    normal = [x / length, y / length, z / length];
  const u = dot(ab, ab),
    v = dot(ab, ac),
    w = dot(ac, ac),
    det = u * w - v * v;
  const edges = [
    [a, ab],
    [b, sub(c, b)],
    [c, sub(a, c)],
  ].map(([point, edge]) => [point, edge, dot(edge, edge)]);
  return {
    a,
    ab,
    ac,
    normal,
    u,
    v,
    w,
    det,
    edges,
    low: Math.min(a[1], b[1], c[1]),
    high: Math.max(a[1], b[1], c[1]),
  };
}

function inFace(face, point) {
  const d = sub(point, face.a),
    s = dot(d, face.ab),
    t = dot(d, face.ac);
  const u = (s * face.w - t * face.v) / face.det,
    v = (t * face.u - s * face.v) / face.det;
  return u >= -EPS && v >= -EPS && u + v <= 1 + EPS;
}

function approach(origin, delta, radius) {
  const a = dot(delta, delta),
    b = dot(origin, delta),
    c = dot(origin, origin) - radius * radius;
  const root = b * b - a * c;
  if (a <= EPS || b >= 0 || root < 0) return Infinity;
  if (c <= 0) return 0;
  return c / (-b + Math.sqrt(root));
}

// Sweep the sphere over the same two triangles that the height field samples.
// Edges and vertices matter at convex ridges and coarse height transitions.
export function prepareTerrainCollision(field) {
  const tiles = Array.from({ length: field.rows }, (_, row) =>
    Array.from({ length: field.cols }, (_, col) => {
      const [a, b, c, d] = field.cell(row, col);
      return [triangle(a, b, c), triangle(a, c, d)];
    }),
  );
  return {
    field,
    overlap(position, radius) {
      const [x, , z] = position;
      const col = (value) =>
        clamp(Math.floor((value - field.x) / field.cellX), 0, field.cols - 1);
      const row = (value) =>
        clamp(Math.floor((value - field.z) / field.cellZ), 0, field.rows - 1);
      if (!field.contains(x, z, -radius)) return null;
      let hit = null;
      for (let j = row(z - radius); j <= row(z + radius); j++)
        for (let i = col(x - radius); i <= col(x + radius); i++) {
          for (const face of tiles[j][i]) {
            if (
              position[1] > face.high + radius ||
              position[1] < face.low - radius
            )
              continue;
            const gap = dot(sub(position, face.a), face.normal);
            if (gap < -radius || gap >= radius) continue;
            let point = at(position, face.normal, -gap);
            if (!inFace(face, point)) {
              let nearest = Infinity;
              for (const [start, edge, size] of face.edges) {
                const along = clamp(
                  dot(sub(position, start), edge) / size,
                  0,
                  1,
                );
                const candidate = at(start, edge, along),
                  delta = sub(position, candidate),
                  distance = dot(delta, delta);
                if (distance < nearest) {
                  point = candidate;
                  nearest = distance;
                }
              }
            }
            const delta = sub(position, point),
              distance = Math.hypot(...delta);
            if (distance >= radius) continue;
            const normal =
              gap <= EPS ? face.normal : delta.map((value) => value / distance);
            // Inside the ground, resolve toward the upper face.
            const depth = radius - (gap < 0 ? -distance : distance);
            if (normal[1] >= 0 && (!hit || depth > hit.depth))
              hit = { point, normal, depth };
          }
        }
      return hit;
    },
    sweep(position, delta, radius) {
      const end = at(position, delta, 1),
        left = Math.min(position[0], end[0]) - radius,
        right = Math.max(position[0], end[0]) + radius;
      const near = Math.min(position[2], end[2]) - radius,
        far = Math.max(position[2], end[2]) + radius;
      if (
        right < field.x ||
        left > field.x + field.width ||
        far < field.z ||
        near > field.z + field.depth
      )
        return null;
      const col = (x) =>
        clamp(Math.floor((x - field.x) / field.cellX), 0, field.cols - 1);
      const row = (z) =>
        clamp(Math.floor((z - field.z) / field.cellZ), 0, field.rows - 1);
      const low = Math.min(position[1], end[1]) - radius - EPS,
        high = Math.max(position[1], end[1]) + radius + EPS;
      let hit = null;
      function consider(time, normal) {
        if (
          !(time >= 0 && time <= 1) ||
          normal[1] < -EPS ||
          dot(delta, normal) >= -EPS
        )
          return;
        if (
          !hit ||
          time < hit.time - EPS ||
          (Math.abs(time - hit.time) <= EPS && normal[1] > hit.normal[1])
        )
          hit = { time, normal };
      }
      function considerRound(time, origin, motion) {
        if (!(time >= 0 && time <= 1)) return;
        const v = at(origin, motion, time),
          length = Math.hypot(...v);
        if (length > EPS)
          consider(
            time,
            v.map((x) => x / length),
          );
      }
      const endRow = row(far),
        endCol = col(right);
      for (let j = row(near); j <= endRow; j++)
        for (let i = col(left); i <= endCol; i++) {
          for (const face of tiles[j][i]) {
            if (low > face.high || high < face.low) continue;
            const n = face.normal,
              approachNormal = dot(delta, n),
              gap = dot(sub(position, face.a), n);
            if (approachNormal < -EPS && gap >= -EPS) {
              const t = Math.max(0, (radius - gap) / approachNormal);
              if (
                t <= 1 &&
                inFace(face, at(at(position, delta, t), n, -radius))
              )
                consider(t, n);
            }
            for (const [start, edge, size] of face.edges) {
              const local = sub(position, start);
              const edgeStart = dot(local, edge) / size,
                edgeDelta = dot(delta, edge) / size;
              const origin = at(local, edge, -edgeStart),
                motion = at(delta, edge, -edgeDelta);
              const t = approach(origin, motion, radius),
                u = edgeStart + t * edgeDelta;
              if (u > EPS && u < 1 - EPS) considerRound(t, origin, motion);
              considerRound(approach(local, delta, radius), local, delta);
            }
          }
        }
      return hit;
    },
  };
}

export class TerrainSphere {
  constructor({
    field,
    collision = null,
    position,
    velocity = [0, 0, 0],
    radius = 4.4,
    gravity = 205,
    restitution = 0.36,
    rollingDrag = 0.46,
    rollingResistance = 0,
    shapeAt = null,
  } = {}) {
    if (
      ![position, velocity].every(
        (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite),
      ) ||
      ![radius, gravity, restitution, rollingDrag, rollingResistance].every(
        Number.isFinite,
      ) ||
      radius <= 0 ||
      gravity <= 0 ||
      restitution < 0 ||
      restitution > 1 ||
      rollingDrag < 0 ||
      rollingResistance < 0 ||
      (shapeAt !== null && typeof shapeAt !== "function")
    )
      throw Error("Invalid terrain ball");
    if (collision && collision.field !== field)
      throw Error("Terrain collision belongs to another height field");
    this.collision = collision ?? prepareTerrainCollision(field);
    Object.assign(this, {
      field,
      position: position.slice(),
      velocity: velocity.slice(),
      radius,
      gravity,
      restitution,
      rollingDrag,
      rollingResistance,
      shapeAt,
    });
    this.shape = shapeAt?.(radius, 0, Math.hypot(...velocity)) ?? null;
    this.accumulator = 0;
    this.steps = 0;
    this.impacts = 0;
    this.grounded = false;
    this.lastContact = null;
  }
  step(ms, afterStep) {
    if (!Number.isFinite(ms) || ms <= 0) return;
    this.accumulator += Math.min(ms, 100) * 0.001;
    while (this.accumulator + EPS >= STEP) {
      this.accumulator = Math.max(0, this.accumulator - STEP);
      this.steps++;
      this.tick();
      if (afterStep?.(STEP * 1000) === false) break;
    }
  }
  resolveShapeOverlap(position) {
    for (let i = 0; i < 4; i++) {
      let deepest = null;
      for (const part of this.shape ?? []) {
        const overlap = this.collision.overlap(
          at(position, part.offset, 1),
          part.radius,
        );
        if (overlap && (!deepest || overlap.depth > deepest.depth))
          deepest = overlap;
      }
      if (!deepest) break;
      position = at(position, deepest.normal, deepest.depth + SKIN);
    }
    return position;
  }
  sleep() {
    this.velocity = [0, 0, 0];
    this.accumulator = 0;
    if (this.shapeAt) {
      this.shape = this.shapeAt(this.radius, this.steps, 0);
      this.position = this.resolveShapeOverlap(this.position);
    }
  }
  tick() {
    let remaining = STEP,
      position = this.position,
      velocity = this.velocity;
    this.shape =
      this.shapeAt?.(this.radius, this.steps, Math.hypot(...velocity)) ?? null;
    const shape = this.shape;
    if (shape) position = this.resolveShapeOverlap(position);
    velocity[1] -= this.gravity * STEP;
    this.grounded = false;
    this.lastContact = null;
    for (let i = 0; i < 4 && remaining > EPS; i++) {
      const delta = velocity.map((x) => x * remaining);
      let hit = shape
        ? null
        : this.collision.sweep(position, delta, this.radius);
      for (const part of shape ?? []) {
        const contact = this.collision.sweep(
          at(position, part.offset, 1),
          delta,
          part.radius,
        );
        if (contact && (!hit || contact.time < hit.time))
          hit = { ...contact, part };
      }
      if (!hit) {
        position = at(position, delta, 1);
        break;
      }
      const { time, normal } = hit,
        speed = dot(velocity, normal);
      const bounce = speed < -12 ? this.restitution : 0;
      const center = at(position, delta, time),
        part = hit.part;
      const lobeCenter = part ? at(center, part.offset, 1) : center;
      this.lastContact ??= {
        point: at(lobeCenter, normal, -(part?.radius ?? this.radius)),
        normal,
        speed: -speed,
        time: (this.steps * STEP - remaining * (1 - time)) * 1000,
        partId: part?.id ?? null,
      };
      if (bounce > 0) this.impacts++;
      position = at(center, normal, SKIN);
      velocity = at(velocity, normal, -speed * (1 + bounce));
      remaining *= 1 - time;
      if (!bounce && normal[1] > 0.12) this.grounded = true;
    }
    if (this.grounded) {
      const decay = Math.exp(-this.rollingDrag * STEP);
      const speed = Math.hypot(velocity[0], velocity[2]);
      const resistance = speed
        ? Math.max(0, 1 - (this.rollingResistance * STEP) / speed)
        : 1;
      velocity = [
        velocity[0] * decay * resistance,
        velocity[1] * decay,
        velocity[2] * decay * resistance,
      ];
    }
    this.position = position;
    this.velocity = velocity;
  }
  snapshot() {
    return {
      position: this.position.slice(),
      velocity: this.velocity.slice(),
      steps: this.steps,
      impacts: this.impacts,
      grounded: this.grounded,
    };
  }
}
