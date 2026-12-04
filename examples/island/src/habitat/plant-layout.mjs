import { regionAt } from "./regions.mjs";
import { natureHash } from "./ecology.mjs";

// Cell indices are integers. All large roots use the centre of their cell;
// small details use quarter-cell anchors, never unbounded random coordinates.
const layouts = new WeakMap();
const floraLayouts = new WeakMap();
export function treeLayout(model) {
  const cached = layouts.get(model);
  if (
    cached?.edits === model.edits &&
    cached?.revision === (model.ecology?.revision ?? 0)
  )
    return cached;
  const side = Math.sqrt(model.cells.length),
    candidates = [];
  for (let i = 0; i < model.cells.length; i++)
    if (
      model.cells[i] === 3 &&
      (model.ecology?.degradation?.[i] ?? 0) < 0.94 &&
      (i % side) % 2 === (model.seed & 1) &&
      Math.floor(i / side) % 2 === ((model.seed >> 1) & 1)
    )
      candidates.push(i);
  const cells = candidates
      .sort((a, b) => natureHash(a, model.seed) - natureHash(b, model.seed))
      .slice(0, 256),
    mask = new Uint8Array(model.cells.length);
  for (const i of cells) mask[i] = 1;
  const result = {
    edits: model.edits,
    revision: model.ecology?.revision ?? 0,
    side,
    cells,
    mask,
  };
  layouts.set(model, result);
  return result;
}
export function floraLayout(model) {
  const old = floraLayouts.get(model),
    revision = model.ecology?.revision ?? 0;
  if (old?.edits === model.edits && old.revision === revision) return old;
  const roots = treeLayout(model),
    side = roots.side,
    bins = new Map(),
    accents = [];
  const add = (i, p) => {
    if (!bins.has(i)) bins.set(i, []);
    bins.get(i).push(p);
  };
  for (const i of roots.cells)
    add(i, { x: (i % side) + 0.5, z: Math.floor(i / side) + 0.5 });
  for (let i = 0; i < model.cells.length && accents.length < 96; i++) {
    const seed = natureHash(i, model.seed),
      region = regionAt(model, i),
      cover =
        (model.cells[i] === 2 || model.cells[i] === 3) &&
        seed % (region === 2 ? 4 : region === 4 ? 9 : 19) === 0;
    const alpine =
      model.cells[i] === 5 &&
      model.heights[i] >= 5 &&
      (model.climate?.heat[i] ?? 0) < 0.1 &&
      seed % 7 === 0;
    if (cover || alpine) {
      const p = {
        i,
        tree: false,
        x: (i % side) + (seed % 2 ? 0.25 : 0.75),
        z: Math.floor(i / side) + ((seed >>> 2) % 2 ? 0.25 : 0.75),
      };
      accents.push(p);
      add(i, p);
    }
  }
  const layout = {
    edits: model.edits,
    revision,
    side,
    trees: roots.cells,
    accents,
    bins,
  };
  floraLayouts.set(model, layout);
  return layout;
}
export function climatePlant(model, i, tree = true) {
  const side = Math.sqrt(model.cells.length),
    e = model.ecology,
    c = model.climate,
    seed = natureHash(i, model.seed);
  // Daily climate, so turning the light to night does not replace the flora.
  const t =
    (e?.settings.temperature ?? 22) -
    Math.max(0, model.heights[i] - 1) * 3.3 +
    (c?.heat[i] ?? 0) * 82;
  const wet = c?.moisture[i] ?? 0.6;
  const nearWater = [i - 1, i + 1, i - side, i + side].some(
    (n) =>
      n >= 0 &&
      n < model.cells.length &&
      (model.cells[n] === 4 || model.cells[n] === 0),
  );
  const band =
    t < 6
      ? "cold"
      : t > 18 && wet < 0.34
        ? "arid"
        : t >= 26 && wet > 0.45
          ? "tropical"
          : "temperate";
  let type;
  if (tree)
    type =
      band === "cold"
        ? [8, 9][seed % 2]
        : band === "arid"
          ? [12, 13][seed % 2]
          : band === "tropical"
            ? nearWater
              ? 3
              : seed % 2
            : [4, 5][seed % 2];
  else
    type =
      band === "cold"
        ? [10, 11][seed % 2]
        : band === "arid"
          ? [14, 15][seed % 2]
          : band === "tropical"
            ? 2
            : [6, 7][seed % 2];
  return { band, type };
}
export function rootClearance(size = 1) {
  return Math.max(0.29, Math.min(0.43, 0.24 + size * 0.09));
}
function nearbyRoots(model, minX, minZ, maxX, maxZ, visit) {
  const { side, bins } = floraLayout(model);
  for (
    let z = Math.max(0, Math.floor(minZ));
    z <= Math.min(side - 1, Math.floor(maxZ));
    z++
  )
    for (
      let x = Math.max(0, Math.floor(minX));
      x <= Math.min(side - 1, Math.floor(maxX));
      x++
    )
      for (const p of bins.get(z * side + x) ?? [])
        if (visit(p.x, p.z) === false) return false;
  return true;
}
export function clearOfRoots(model, x, z, size = 1) {
  const r = rootClearance(size);
  return nearbyRoots(
    model,
    x - r,
    z - r,
    x + r,
    z + r,
    (rx, rz) => Math.hypot(x - rx, z - rz) >= r,
  );
}
export function safeAnimalPosition(model, i, rx = 0.5, rz = 0.5, size = 1) {
  const side = Math.sqrt(model.cells.length),
    x = i % side,
    z = Math.floor(i / side),
    p = { x: x + 0.2 + rx * 0.6, z: z + 0.2 + rz * 0.6 };
  if (clearOfRoots(model, p.x, p.z, size)) return p;
  const corners = [0.12, 0.32, 0.68, 0.88].flatMap((dx) =>
    [0.12, 0.32, 0.68, 0.88].map((dz) => ({ x: x + dx, z: z + dz })),
  );
  return (
    corners
      .filter((q) => clearOfRoots(model, q.x, q.z, size))
      .sort(
        (a, b) =>
          Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z),
      )[0] ?? p
  );
}
export function clearRootPath(model, from, to, size = 1) {
  const r = rootClearance(size),
    dx = to.x - from.x,
    dz = to.z - from.z,
    len = dx * dx + dz * dz;
  return nearbyRoots(
    model,
    Math.min(from.x, to.x) - r,
    Math.min(from.z, to.z) - r,
    Math.max(from.x, to.x) + r,
    Math.max(from.z, to.z) + r,
    (x, z) => {
      const t = len
        ? Math.max(
            0,
            Math.min(1, ((x - from.x) * dx + (z - from.z) * dz) / len),
          )
        : 0;
      // A legacy save may start inside a root: allow an outward escape.
      if (
        t === 0 &&
        Math.hypot(to.x - x, to.z - z) > Math.hypot(from.x - x, from.z - z)
      )
        return true;
      return Math.hypot(from.x + dx * t - x, from.z + dz * t - z) >= r;
    },
  );
}
export function animalDestination(model, from, target, rx, rz, size = 1) {
  const side = Math.sqrt(model.cells.length),
    x = target % side,
    z = Math.floor(target / side);
  const preferred = safeAnimalPosition(model, target, rx, rz, size);
  const candidates = [
    preferred,
    ...[
      [0.12, 0.12],
      [0.88, 0.12],
      [0.12, 0.88],
      [0.88, 0.88],
    ].map(([dx, dz]) => ({ x: x + dx, z: z + dz })),
  ];
  return (
    candidates.find(
      (p) =>
        clearOfRoots(model, p.x, p.z, size) &&
        clearRootPath(model, from, p, size),
    ) ?? null
  );
}
