// Habitat sandbox. Plain data: no renderer, DOM, wall clock or storage dependency.
import {
  ensureEcology,
  advanceEcology,
  climateFields,
  saveEcology,
  restoreEcology,
  sculpt,
  NATURE_TOOLS,
} from "./ecology.mjs";
import { safeAnimalPosition, clearOfRoots } from "./plant-layout.mjs";
import {
  ensureAnimalNeeds,
  saveWorldLife,
  restoreWorldLife,
  navigationFor,
  dangerAt,
  populationGrid,
} from "./animal-world.mjs";
import { prepareAnimalFrame, advanceAnimal } from "./animal-behavior.mjs";
import { COVER_TOOLS, paintCover } from "./regions.mjs";
import {
  ensureCycle,
  advanceCycle,
  saveCycle,
  restoreCycle,
  recordWorld,
} from "./world-cycle.mjs";
import { carryingCapacity, mayArrive } from "./capacity.mjs";
import { landChangeStep } from "./land-change.mjs";
import { encounters } from "./encounters.mjs";
export const SIDE = 48,
  TOTAL = SIDE * SIDE;
export const TILE = {
  sea: 0,
  bare: 1,
  grass: 2,
  forest: 3,
  water: 4,
  rock: 5,
  path: 6,
};
export const BIOMES = ["grass", "forest", "water", "rock"];
export const HERD_LIMIT = 64,
  MAX_RESIDENTS = 1536;
export const SPECIES = [
  {
    id: "rabbit",
    name: "欧洲兔",
    biome: "grass",
    need: 18,
    step: 20,
    size: 0.74,
    pace: 1.7,
  },
  {
    id: "chicken",
    name: "母鸡",
    biome: "grass",
    need: 32,
    step: 22,
    size: 0.66,
    pace: 1.5,
  },
  {
    id: "sheep",
    name: "绵羊",
    biome: "grass",
    need: 54,
    step: 24,
    size: 1.02,
    pace: 1.1,
  },
  {
    id: "deer",
    name: "梅花鹿",
    biome: "grass",
    need: 96,
    step: 28,
    size: 1.15,
    pace: 1.25,
  },
  {
    id: "alpaca",
    name: "羊驼",
    biome: "grass",
    need: 145,
    step: 30,
    size: 1.2,
    pace: 1.05,
  },
  {
    id: "zebra",
    name: "斑马",
    biome: "grass",
    need: 205,
    step: 35,
    size: 1.32,
    pace: 1.2,
  },
  {
    id: "giraffe",
    name: "长颈鹿",
    biome: "grass",
    need: 275,
    step: 40,
    size: 1.95,
    pace: 0.8,
  },
  {
    id: "elephant",
    name: "亚洲象",
    biome: "grass",
    need: 355,
    step: 45,
    size: 1.85,
    pace: 0.75,
    extra: { forest: 35 },
  },
  {
    id: "goat",
    name: "山羊",
    biome: "rock",
    need: 12,
    step: 12,
    size: 0.99,
    pace: 1.3,
  },
  {
    id: "tortoise",
    name: "陆龟",
    biome: "rock",
    need: 27,
    step: 14,
    size: 0.67,
    pace: 0.5,
  },
  {
    id: "burrowing-owl",
    name: "穴鸮",
    biome: "rock",
    need: 50,
    step: 16,
    size: 0.62,
    pace: 0.8,
  },
  {
    id: "komodo",
    name: "科莫多巨蜥",
    biome: "rock",
    need: 82,
    step: 18,
    size: 1.13,
    pace: 0.7,
  },
  {
    id: "panda",
    name: "小熊猫",
    biome: "forest",
    need: 20,
    step: 17,
    size: 0.88,
    pace: 1.1,
  },
  {
    id: "peafowl",
    name: "孔雀",
    biome: "forest",
    need: 42,
    step: 20,
    size: 1.13,
    pace: 1,
  },
  {
    id: "ring-tailed-lemur",
    name: "环尾狐猴",
    biome: "forest",
    need: 70,
    step: 24,
    size: 0.95,
    pace: 1.3,
  },
  {
    id: "giant-panda",
    name: "大熊猫",
    biome: "forest",
    need: 110,
    step: 28,
    size: 1.23,
    pace: 0.65,
  },
  {
    id: "bear",
    name: "棕熊",
    biome: "forest",
    need: 158,
    step: 32,
    size: 1.48,
    pace: 0.85,
  },
  {
    id: "tiger",
    name: "老虎",
    biome: "forest",
    need: 215,
    step: 36,
    size: 1.34,
    pace: 1.15,
  },
  {
    id: "duck",
    name: "绿头鸭",
    biome: "water",
    need: 12,
    step: 13,
    size: 0.73,
    pace: 1.1,
  },
  {
    id: "koi",
    name: "锦鲤",
    biome: "water",
    need: 28,
    step: 15,
    size: 0.82,
    pace: 1.4,
    aquatic: true,
  },
  {
    id: "capy",
    name: "水豚",
    biome: "water",
    need: 48,
    step: 18,
    size: 1.02,
    pace: 0.85,
  },
  {
    id: "frog",
    name: "树蛙",
    biome: "water",
    need: 75,
    step: 20,
    size: 0.48,
    pace: 1.5,
  },
  {
    id: "axolotl",
    name: "墨西哥钝口螈",
    biome: "water",
    need: 108,
    step: 24,
    size: 0.7,
    pace: 0.8,
    aquatic: true,
  },
  {
    id: "alligator",
    name: "美洲短吻鳄",
    biome: "water",
    need: 155,
    step: 30,
    size: 1.52,
    pace: 0.65,
    extra: { grass: 60 },
  },
];
export const BY_ID = Object.fromEntries(SPECIES.map((s) => [s.id, s]));
export const BIOME_NAMES = {
  grass: "草地",
  forest: "林地",
  water: "水塘",
  rock: "岩地",
};
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
export function random(model) {
  let n = model.randomState | 0;
  n ^= n << 13;
  n ^= n >>> 17;
  n ^= n << 5;
  model.randomState = n >>> 0;
  return model.randomState / 4294967296;
}
export function neighbours(i) {
  const x = i % SIDE,
    z = Math.floor(i / SIDE);
  return [
    x > 0 ? i - 1 : -1,
    x < SIDE - 1 ? i + 1 : -1,
    z > 0 ? i - SIDE : -1,
    z < SIDE - 1 ? i + SIDE : -1,
  ].filter((n) => n >= 0);
}
export function cellAt(x, z) {
  return Math.floor(z) * SIDE + Math.floor(x);
}
export function analyse(model) {
  const regions = Object.fromEntries(BIOMES.map((b) => [b, []]));
  const seen = new Uint8Array(TOTAL);
  for (let i = 0; i < TOTAL; i++) {
    const biome = BIOMES.find((b) => TILE[b] === model.cells[i]);
    if (!biome || seen[i]) continue;
    const region = [i];
    seen[i] = 1;
    for (let q = 0; q < region.length; q++)
      for (const n of neighbours(region[q])) {
        if (
          !seen[n] &&
          model.cells[n] === TILE[biome] &&
          Math.abs(model.heights[n] - model.heights[region[q]]) <= 1
        ) {
          seen[n] = 1;
          region.push(n);
        }
      }
    regions[biome].push(region);
  }
  const area = {},
    largest = {},
    membership = {};
  for (const biome of BIOMES) {
    regions[biome].sort((a, b) => b.length - a.length);
    area[biome] = regions[biome].reduce((n, r) => n + r.length, 0);
    largest[biome] = regions[biome][0] ?? [];
  }
  for (const biome of BIOMES) {
    const mask = new Uint8Array(TOTAL);
    for (const i of largest[biome]) mask[i] = 1;
    membership[biome] = mask;
  }
  model.analysis = { regions, area, largest, membership };
  model.density = carryingCapacity(model, SPECIES);
  const counts = new Map();
  for (const a of model.animals)
    counts.set(a.species, (counts.get(a.species) ?? 0) + 1);
  model.habitats = SPECIES.map((spec) => {
    const region = largest[spec.biome];
    const extra = Object.entries(spec.extra ?? {}).every(
      ([biome, n]) => largest[biome].length >= n,
    );
    const eligible = region.length >= spec.need && extra;
    const capacity = eligible
      ? Math.min(
          HERD_LIMIT,
          Math.max(0, model.density.shares[spec.id] ?? 0),
          2 + Math.floor((region.length - spec.need) / spec.step),
        )
      : 0;
    const count = counts.get(spec.id) ?? 0;
    return {
      id: spec.id,
      area: region.length,
      capacity,
      count,
      eligible,
      progress: Math.min(1, region.length / spec.need),
      extra,
    };
  });
  return model.analysis;
}
export function createModel(seed = 21, terrain = null) {
  const cells = new Uint8Array(TOTAL),
    heights = new Uint8Array(TOTAL);
  for (let z = 0; z < SIDE; z++)
    for (let x = 0; x < SIDE; x++) {
      const i = z * SIDE + x;
      const land = terrain
        ? terrain.height[i] > 0
        : Math.hypot((x - 23.5) / 19, (z - 23.5) / 16) <
          1 + 0.055 * Math.sin(x * 0.7 + z * 0.3 + seed);
      if (land) {
        cells[i] = TILE.bare;
        heights[i] = 1;
      }
    }
  // A modest meadow at the centre; the rest is land the player can restore.
  for (let z = 22; z <= 29; z++)
    for (let x = 18; x <= 28; x++) {
      const i = z * SIDE + x;
      if (cells[i]) cells[i] = TILE.grass;
    }
  for (let z = 21; z <= 23; z++)
    for (let x = 16; x <= 18; x++) {
      const i = z * SIDE + x;
      if (cells[i]) cells[i] = TILE.forest;
    }
  for (let z = 30; z <= 35; z++)
    for (let x = 22; x <= 23; x++) {
      const i = z * SIDE + x;
      if (cells[i]) cells[i] = TILE.path;
    }
  const model = {
    version: 1,
    seed,
    randomState: (seed ^ 0xa16b923f) >>> 0,
    cells,
    heights,
    animals: [],
    discovered: [],
    nextId: 1,
    time: 0,
    arrivalIn: 1,
    edits: 0,
    analysis: null,
    habitats: [],
    events: [],
  };
  analyse(model);
  ensureEcology(model);
  climateFields(model);
  for (const spec of SPECIES.slice(0, 3))
    for (let n = 0; n < 2; n++) spawnAnimal(model, spec);
  model.events = [];
  return model;
}
function validRegion(model, spec) {
  return model.analysis.largest[spec.biome];
}
function place(model, spec) {
  const region = validRegion(model, spec).filter(
    (i) => dangerAt(model, i) < 0.5,
  );
  if (!region.length) return null;
  // Spread newcomers out. Several animals can visit the same habitat cell.
  let chosen = region[Math.floor(random(model) * region.length)];
  for (let n = 0; n < 10; n++) {
    const i = region[Math.floor(random(model) * region.length)],
      x = (i % SIDE) + 0.5,
      z = Math.floor(i / SIDE) + 0.5;
    if (
      model.animals.every(
        (a) => a.sheltered || Math.hypot(a.x - x, a.z - z) > 0.62,
      )
    ) {
      chosen = i;
      break;
    }
  }
  const pop = populationGrid(model, BY_ID);
  for (let n = 0; n < Math.min(24, region.length); n++) {
    const i =
        n === 0 ? chosen : region[Math.floor(random(model) * region.length)],
      p = safeAnimalPosition(model, i, random(model), random(model), spec.size);
    if (pop.available({ id: -1, species: spec.id }, p.x, p.z)) return p;
  }
  return null;
}
function spawnAnimal(model, spec) {
  const spot = place(model, spec),
    status = model.habitats.find((s) => s.id === spec.id);
  if (
    !spot ||
    !status?.eligible ||
    status.count >= status.capacity ||
    !mayArrive(model, spec) ||
    model.animals.length >= MAX_RESIDENTS
  )
    return false;
  const first = !model.discovered.includes(spec.id);
  if (first) model.discovered.push(spec.id);
  const coat = status.count % 6;
  const actor = {
    id: model.nextId++,
    species: spec.id,
    ...spot,
    coat,
    heading: random(model),
    phase: random(model),
    wait: 0.6 + random(model) * 3,
    move: null,
    sheltered: false,
    arrived: model.time,
    excitedUntil: model.time + 4,
  };
  ensureAnimalNeeds(actor, model.seed);
  model.animals.push(actor);
  status.count++;
  if (model.density?.budgets[spec.biome])
    model.density.budgets[spec.biome].count++;
  model.events.push({ type: "arrival", species: spec.id, first, id: actor.id });
  return true;
}
function rehome(model) {
  for (const actor of model.animals) {
    const spec = BY_ID[actor.species],
      i = cellAt(actor.x, actor.z);
    const allowed = navigationFor(model, spec).mask[i];
    actor.trail = null;
    if (allowed) {
      actor.sheltered = false;
      if (!clearOfRoots(model, actor.x, actor.z, spec.size)) {
        Object.assign(actor, safeAnimalPosition(model, i, 0.5, 0.5, spec.size));
        actor.move = null;
      }
      if (
        actor.move &&
        !navigationFor(model, spec).mask[cellAt(actor.move.toX, actor.move.toZ)]
      )
        actor.move = null;
      continue;
    }
    actor.move = null;
    const spot = place(model, spec);
    if (spot) {
      Object.assign(actor, spot);
      actor.sheltered = false;
      actor.wait = 1 + random(model) * 2;
    } else actor.sheltered = true; // Kept in care; restored habitat brings this same animal back.
  }
}
export function brushCells(x, z, radius = 1) {
  const result = [];
  for (let dz = -radius; dz <= radius; dz++)
    for (let dx = -radius; dx <= radius; dx++) {
      const xx = Math.floor(x) + dx,
        zz = Math.floor(z) + dz;
      if (
        dx * dx + dz * dz > (radius + 0.45) ** 2 ||
        xx < 3 ||
        zz < 3 ||
        xx >= SIDE - 3 ||
        zz >= SIDE - 3
      )
        continue;
      result.push(zz * SIDE + xx);
    }
  return result;
}
export function paint(model, indices, tool) {
  if (COVER_TOOLS.includes(tool)) {
    ensureEcology(model);
    const n = paintCover(model, indices, tool);
    if (n) {
      analyse(model);
      rehome(model);
    }
    return n;
  }
  if (NATURE_TOOLS.includes(tool)) {
    const n = sculpt(model, indices, tool);
    if (n) {
      model.edits++;
      analyse(model);
      rehome(model);
    }
    return n;
  }
  if (!Object.hasOwn(TILE, tool) || tool === "sea") return 0;
  const ecology = ensureEcology(model);
  let changed = 0;
  const edited = [];
  for (const i of new Set(indices)) {
    if (!Number.isInteger(i) || i < 0 || i >= TOTAL) continue;
    const x = i % SIDE,
      z = Math.floor(i / SIDE);
    if (x < 3 || z < 3 || x >= SIDE - 3 || z >= SIDE - 3) continue;
    // A pond can be dug in land; keep the surrounding sea outside the editable park.
    if (model.cells[i] === TILE.sea) continue;
    if (model.cells[i] === TILE[tool]) continue;
    model.cells[i] = TILE[tool];
    model.heights[i] =
      tool === "water"
        ? 0
        : tool === "rock"
          ? Math.max(2, model.heights[i])
          : Math.max(1, model.heights[i]);
    changed++;
    edited.push(i);
    ecology.age[i] = 0;
    ecology.cover[i] = 0;
    ecology.succession[i] =
      tool === "forest" ? 0.65 : tool === "grass" ? 0.15 : 0;
    if (tool === "water" || tool === "bare") ecology.vents[i] = 0;
  }
  if (changed) {
    model.edits++;
    ecology.revision++;
    analyse(model);
    climateFields(model, model.environment);
    rehome(model);
    reactToHabitat(model, edited, tool);
    model.arrivalIn = Math.min(model.arrivalIn, 0.8);
  }
  return changed;
}
// One bounded flood per edit, then a few nearby residents follow real connected
// cells into the new habitat. Fish never cross a meadow to reach a new pond.
export function reactToHabitat(model, edited, biome) {
  if (!BIOMES.includes(biome)) return 0;
  const mask = model.analysis.membership[biome],
    targets = edited.filter((i) => mask[i]);
  if (!targets.length) return 0;
  const parent = new Int32Array(TOTAL).fill(-1),
    queue = [...targets];
  for (const i of targets) parent[i] = i;
  for (let q = 0; q < queue.length; q++)
    for (const n of neighbours(queue[q]))
      if (
        mask[n] &&
        parent[n] < 0 &&
        Math.abs(model.heights[n] - model.heights[queue[q]]) <= 1
      ) {
        parent[n] = queue[q];
        queue.push(n);
      }
  const candidates = model.animals.filter(
    (a) =>
      !a.sheltered &&
      BY_ID[a.species].biome === biome &&
      parent[cellAt(a.x, a.z)] >= 0,
  );
  const centre = targets[0],
    cx = centre % SIDE,
    cz = Math.floor(centre / SIDE);
  candidates.sort(
    (a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz),
  );
  let reacted = 0;
  for (const a of candidates.slice(0, 10)) {
    let i = cellAt(a.x, a.z);
    const trail = [];
    while (parent[i] !== i && trail.length < 24) {
      i = parent[i];
      trail.push(i);
    }
    if (parent[i] !== i) continue;
    a.move = null;
    a.trail = trail;
    a.wait = 0;
    a.excitedUntil = model.time + 8;
    reacted++;
  }
  return reacted;
}
export function advance(model, dt) {
  dt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
  model.time += dt;
  model.arrivalIn -= dt;
  const cycle = ensureCycle(model);
  advanceCycle(model, dt);
  if (landChangeStep(model)) {
    analyse(model);
    rehome(model);
    climateFields(model, model.environment);
  }
  if (advanceEcology(model, dt, model.environment))
    model.ecologyGeometryDirty = true;
  if (model.arrivalIn <= 0) {
    analyse(model);
    const candidates = model.habitats.filter(
      (h) =>
        h.eligible &&
        h.count < h.capacity &&
        mayArrive(model, BY_ID[h.id]) &&
        (cycle.recovery[h.id] ?? 0) <= cycle.elapsed,
    );
    // Welcome a new species before filling an already familiar herd.
    candidates.sort(
      (a, b) =>
        Number(model.discovered.includes(a.id)) -
          Number(model.discovered.includes(b.id)) ||
        a.count - b.count ||
        SPECIES.findIndex((s) => s.id === a.id) -
          SPECIES.findIndex((s) => s.id === b.id),
    );
    if (candidates.length) {
      const spec = BY_ID[candidates[0].id],
        parents = model.animals.filter(
          (a) =>
            a.species === spec.id &&
            !a.sheltered &&
            (a.juvenileUntil ?? 0) <= model.time &&
            a.needs.food > 0.65 &&
            a.needs.comfort > 0.6,
        );
      const born =
        parents.length >= 2 &&
        model.time > 180 &&
        (model.lastBirth?.[spec.id] ?? 0) + 180 < model.time;
      if (spawnAnimal(model, spec) && born) {
        const baby = model.animals.at(-1);
        baby.juvenileUntil = model.time + 150;
        model.lastBirth ??= {};
        model.lastBirth[spec.id] = model.time;
        recordWorld(model, `${spec.name}族群迎来幼崽。`, "birth");
      }
    }
    model.arrivalIn = 5;
  }
  const context = prepareAnimalFrame(model, dt, BY_ID);
  for (const a of model.animals)
    advanceAnimal(model, a, BY_ID[a.species], dt, context, random);
  if (encounters(model, dt, BY_ID)) analyse(model);
}

export function snapshot(model) {
  return {
    version: 1,
    seed: model.seed,
    randomState: model.randomState,
    cells: [...model.cells],
    heights: [...model.heights],
    animals: model.animals.map((a) => ({
      id: a.id,
      species: a.species,
      x: a.x,
      z: a.z,
      coat: a.coat,
      heading: a.heading,
      phase: a.phase,
      wait: a.wait,
      move: a.move ? { ...a.move } : null,
      sheltered: a.sheltered,
      arrived: a.arrived,
      needs: { ...ensureAnimalNeeds(a, model.seed) },
      activity: a.activity,
      actionUntil: a.actionUntil,
      juvenileUntil: a.juvenileUntil,
      territory: a.territory,
      huntCooldown: a.huntCooldown,
      territoryCooldown: a.territoryCooldown,
    })),
    discovered: [...model.discovered],
    nextId: model.nextId,
    time: model.time,
    arrivalIn: model.arrivalIn,
    edits: model.edits,
    ecology: saveEcology(model),
    worldLife: saveWorldLife(model),
    cycle: saveCycle(model),
    lastBirth: { ...model.lastBirth },
  };
}

export function restore(data) {
  if (
    !data ||
    data.version !== 1 ||
    !Number.isInteger(data.seed) ||
    !Array.isArray(data.cells) ||
    data.cells.length !== TOTAL ||
    !Array.isArray(data.heights) ||
    data.heights.length !== TOTAL
  )
    throw Error("存档格式不正确");
  if (
    data.cells.some((n) => !Number.isInteger(n) || n < 0 || n > 6) ||
    data.heights.some((n) => !Number.isInteger(n) || n < 0 || n > 10)
  )
    throw Error("存档地形不正确");
  if (
    !Array.isArray(data.animals) ||
    data.animals.length > MAX_RESIDENTS ||
    !Array.isArray(data.discovered) ||
    data.discovered.some((id) => !BY_ID[id])
  )
    throw Error("存档动物不正确");
  const ids = new Set();
  for (const a of data.animals) {
    if (
      !BY_ID[a.species] ||
      !Number.isInteger(a.id) ||
      ids.has(a.id) ||
      !Number.isFinite(a.x) ||
      !Number.isFinite(a.z) ||
      a.x < 0 ||
      a.x >= SIDE ||
      a.z < 0 ||
      a.z >= SIDE ||
      !Number.isInteger(a.coat) ||
      a.coat < 0 ||
      a.coat > 5 ||
      ![a.heading, a.phase, a.wait].every(Number.isFinite)
    )
      throw Error("存档居民不正确");
    ids.add(a.id);
  }
  for (const a of data.animals) {
    if (
      a.needs &&
      ["food", "water", "energy", "social", "comfort"].some(
        (k) => !Number.isFinite(a.needs[k]) || a.needs[k] < 0 || a.needs[k] > 1,
      )
    )
      throw Error("居民需求存档不正确");
    if (
      a.actionUntil !== undefined &&
      (!Number.isFinite(a.actionUntil) ||
        a.actionUntil < 0 ||
        a.actionUntil > data.time + 120)
    )
      throw Error("居民活动存档不正确");
  }
  for (const spec of SPECIES)
    if (data.animals.filter((a) => a.species === spec.id).length > HERD_LIMIT)
      throw Error("存档种群不正确");
  if (
    !Number.isFinite(data.time) ||
    data.time < 0 ||
    !Number.isInteger(data.nextId) ||
    data.nextId <= Math.max(0, ...ids)
  )
    throw Error("存档时间不正确");
  const model = {
    ...data,
    ecology: null,
    worldLife: null,
    cycle: null,
    cells: Uint8Array.from(data.cells),
    heights: Uint8Array.from(data.heights),
    animals: data.animals.map((a) => ({
      ...a,
      needs: a.needs ? { ...a.needs } : undefined,
      move: null,
      trail: null,
      goal: null,
      excitedUntil: 0,
      activity: ["eat", "drink", "rest", "sleep", "shelter", "social"].includes(
        a.activity,
      )
        ? a.activity
        : "roam",
      actionUntil: a.actionUntil ?? 0,
    })),
    discovered: [...new Set(data.discovered)],
    events: [],
    analysis: null,
    habitats: [],
  };
  model.randomState = data.randomState >>> 0 || 1;
  model.arrivalIn = clamp(data.arrivalIn ?? 1, 0, 3);
  model.edits = Number.isInteger(data.edits) ? data.edits : 0;
  restoreEcology(model, data.ecology);
  restoreCycle(model, data.cycle);
  climateFields(model);
  restoreWorldLife(model, data.worldLife);
  analyse(model);
  for (const a of model.animals) {
    ensureAnimalNeeds(a, model.seed);
    if (
      !Number.isFinite(a.juvenileUntil) ||
      a.juvenileUntil < 0 ||
      a.juvenileUntil > model.time + 160
    )
      a.juvenileUntil = 0;
    if (!Number.isFinite(a.huntCooldown) || a.huntCooldown > model.time + 120)
      a.huntCooldown = 0;
    if (
      a.territory &&
      (!Number.isFinite(a.territory.x) || !Number.isFinite(a.territory.z))
    )
      a.territory = null;
  }
  rehome(model);
  return model;
}
