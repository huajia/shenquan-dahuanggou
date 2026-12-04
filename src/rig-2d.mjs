// Extracted from the paper-character rig: artwork, poses and timing belong to
// each project. No scheduler, physics results or inventory mutation lives here.
export const multiply2D = (a, b) => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];
export const transformPoint2D = (m, p) => ({
  x: m[0] * p.x + m[2] * p.y + m[4],
  y: m[1] * p.x + m[3] * p.y + m[5],
});
const finite = (values) => values.every(Number.isFinite);
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

export function createRig2D({ bones, sockets = [] }) {
  if (!Array.isArray(bones) || !bones.length) throw Error("Bones are required");
  const byId = new Map(),
    ordered = [],
    visiting = new Set(),
    visited = new Set();
  for (const bone of bones) {
    if (
      !bone.id ||
      byId.has(bone.id) ||
      !Array.isArray(bone.bind) ||
      bone.bind.length !== 2 ||
      !finite(bone.bind)
    )
      throw Error("Invalid or duplicate bone");
    if (
      bone.limits &&
      (bone.limits.length !== 2 ||
        !finite(bone.limits) ||
        bone.limits[0] > bone.limits[1])
    )
      throw Error("Invalid joint limits");
    byId.set(bone.id, {
      id: bone.id,
      parent: bone.parent ?? null,
      bind: [...bone.bind],
      limits: bone.limits ? [...bone.limits] : null,
    });
  }
  if ([...byId.values()].filter((b) => !b.parent).length !== 1)
    throw Error("Exactly one world root is required");
  function visit(bone) {
    if (visited.has(bone.id)) return;
    if (visiting.has(bone.id)) throw Error("Cyclic bone hierarchy");
    visiting.add(bone.id);
    if (bone.parent) {
      if (!byId.has(bone.parent)) throw Error("Missing bone parent");
      visit(byId.get(bone.parent));
    }
    visiting.delete(bone.id);
    visited.add(bone.id);
    ordered.push(bone);
  }
  for (const bone of byId.values()) visit(bone);
  const names = new Set();
  const attachments = sockets.map((socket) => {
    if (
      !socket.id ||
      names.has(socket.id) ||
      !byId.has(socket.bone) ||
      !Array.isArray(socket.offset) ||
      socket.offset.length !== 2 ||
      !finite(socket.offset)
    )
      throw Error("Invalid socket");
    names.add(socket.id);
    return { ...socket, offset: [...socket.offset] };
  });
  return {
    sample({ position = { x: 0, y: 0 }, scale = 1, pose = {} } = {}) {
      if (!finite([position.x, position.y, scale]) || scale <= 0)
        throw Error("Invalid actor placement");
      const world = new Map(),
        clamped = [];
      for (const bone of ordered) {
        const motion = pose[bone.id] ?? {},
          raw = motion.angle ?? 0;
        if (!finite([raw, motion.x ?? 0, motion.y ?? 0]))
          throw Error("Non-finite bone pose");
        const angle = bone.limits ? clamp(raw, ...bone.limits) : raw;
        if (angle !== raw) clamped.push(bone.id);
        const radians = (angle * Math.PI) / 180,
          cos = Math.cos(radians),
          sin = Math.sin(radians);
        const local = bone.parent
          ? [
              cos,
              sin,
              -sin,
              cos,
              bone.bind[0] + (motion.x ?? 0),
              bone.bind[1] + (motion.y ?? 0),
            ]
          : [scale, 0, 0, scale, position.x, position.y];
        world.set(
          bone.id,
          bone.parent ? multiply2D(world.get(bone.parent), local) : local,
        );
      }
      const points = Object.fromEntries(
        attachments.map((socket) => {
          const matrix = multiply2D(world.get(socket.bone), [
            1,
            0,
            0,
            1,
            ...socket.offset,
          ]);
          return [
            socket.id,
            { ...transformPoint2D(matrix, { x: 0, y: 0 }), matrix },
          ];
        }),
      );
      return { world, sockets: points, clamped };
    },
  };
}

export function solveTwoLink({ root, target, lengthA, lengthB, bend = 1 }) {
  if (
    !finite([root.x, root.y, target.x, target.y, lengthA, lengthB, bend]) ||
    lengthA <= 0 ||
    lengthB <= 0
  )
    throw Error("Invalid two-link chain");
  const dx = target.x - root.x,
    dy = target.y - root.y,
    raw = Math.hypot(dx, dy),
    minimum = Math.abs(lengthA - lengthB),
    maximum = lengthA + lengthB;
  if (raw === 0 && lengthA === lengthB)
    return {
      joint: { x: root.x + lengthA, y: root.y },
      end: { ...root },
      reachable: true,
      error: 0,
    };
  const distance = clamp(raw, minimum + 1e-9, maximum - 1e-9),
    heading = raw > 1e-9 ? Math.atan2(dy, dx) : 0;
  const alpha = Math.acos(
    clamp(
      (lengthA ** 2 + distance ** 2 - lengthB ** 2) / (2 * lengthA * distance),
      -1,
      1,
    ),
  );
  const angle = heading + (bend >= 0 ? 1 : -1) * alpha;
  const joint = {
    x: root.x + Math.cos(angle) * lengthA,
    y: root.y + Math.sin(angle) * lengthA,
  };
  const end = {
    x: root.x + Math.cos(heading) * distance,
    y: root.y + Math.sin(heading) * distance,
  };
  return {
    joint,
    end,
    reachable: raw >= minimum && raw <= maximum,
    error: Math.hypot(end.x - target.x, end.y - target.y),
  };
}

export class FootPlant {
  constructor() {
    this.reset();
  }
  update({ supporting, worldPoint }) {
    if (!finite([worldPoint.x, worldPoint.y]))
      throw Error("Invalid contact point");
    if (supporting && !this.supporting) this.lock = { ...worldPoint };
    if (!supporting) this.lock = null;
    this.supporting = !!supporting;
    return { ...(this.lock ?? worldPoint) };
  }
  reset() {
    this.lock = null;
    this.supporting = false;
  }
}

export function paintBitmapRig(ctx, sample, layers) {
  for (const layer of layers) {
    const matrix = sample.world.get(layer.bone);
    if (
      !matrix ||
      !layer.image ||
      !finite([layer.x, layer.y, layer.width, layer.height]) ||
      layer.width <= 0 ||
      layer.height <= 0
    )
      throw Error("Invalid bitmap attachment");
    ctx.save();
    try {
      ctx.transform(...matrix);
      ctx.drawImage(layer.image, layer.x, layer.y, layer.width, layer.height);
    } finally {
      ctx.restore();
    }
  }
}

export const rig2DPlugin = {
  id: "rig-2d",
  apiVersion: 1,
  provides: ["rig-2d"],
  install() {},
  register(registry) {
    registry.provide(this.id, "rig-2d", {
      createRig2D,
      solveTwoLink,
      FootPlant,
      paintBitmapRig,
    });
  },
};
