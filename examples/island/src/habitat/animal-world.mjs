import { naturalCover, coverFood } from "./regions.mjs";
import { climateInfluence } from "./world-cycle.mjs";
import { landWarning } from "./land-change.mjs";
import { rulesFor, footRadius } from "./animal-rules.mjs";
import { natureHash } from "./ecology.mjs";
const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, n));
const cache = new WeakMap();
export function adjacent(i, side) {
  const x = i % side,
    z = Math.floor(i / side);
  return [
    x > 0 ? i - 1 : -1,
    x < side - 1 ? i + 1 : -1,
    z > 0 ? i - side : -1,
    z < side - 1 ? i + side : -1,
  ].filter((n) => n >= 0);
}
export function indexAt(model, x, z) {
  const s = Math.sqrt(model.cells.length);
  return Math.floor(z) * s + Math.floor(x);
}

export function ensureAnimalNeeds(actor, seed = 21) {
  if (!actor.needs) {
    const h = natureHash(actor.id, seed);
    actor.needs = {
      food: 0.58 + (h % 25) / 100,
      water: 0.64 + ((h >>> 6) % 25) / 100,
      energy: 0.7 + ((h >>> 12) % 24) / 100,
      social: 0.65,
      comfort: 0.85,
    };
  }
  actor.activity ??= "roam";
  actor.actionUntil ??= 0;
  return actor.needs;
}
function plantPotential(model, i) {
  const tile = model.cells[i],
    wet = model.climate?.moisture[i] ?? 0.55,
    heat = model.climate?.heat[i] ?? 0,
    snow = model.ecology?.snow[i] ?? 0;
  return (
    Math.min(
      1,
      [0, 0.04, 0.94, 0.78, 0.52, 0.36, 0.03][tile] *
        coverFood(model, i) *
        (1 + climateInfluence(model, i).grow * 0.3),
    ) *
    clamp(0.35 + wet * 0.9) *
    clamp(1 - heat * 1.5) *
    clamp(1 - snow * 0.85)
  );
}
export function ensureWorldLife(model) {
  if (model.worldLife) return model.worldLife;
  const n = model.cells.length,
    plants = new Float32Array(n),
    fauna = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    plants[i] = plantPotential(model, i);
    fauna[i] = [0, 0.03, 0.34, 0.55, 0.7, 0.24, 0.03][model.cells[i]];
  }
  return (model.worldLife = {
    plants,
    fauna,
    tick: 0,
    revision: 0,
    edits: model.edits,
    tiles: new Uint8Array(model.cells),
  });
}
export function advanceResources(model, dt) {
  const life = ensureWorldLife(model);
  life.tick += dt;
  if (life.edits !== model.edits) {
    for (let i = 0; i < model.cells.length; i++) {
      const p = plantPotential(model, i);
      if (life.tiles[i] !== model.cells[i]) {
        life.plants[i] = p * 0.4;
        life.fauna[i] = model.cells[i] === 4 ? 0.15 : 0.06;
        life.tiles[i] = model.cells[i];
      } else life.plants[i] = Math.min(life.plants[i], p);
      if (model.cells[i] === 0) {
        life.plants[i] = 0;
        life.fauna[i] = 0;
      }
    }
    life.edits = model.edits;
    life.revision++;
  }
  if (life.tick < 1) return;
  const step = life.tick;
  life.tick = 0;
  for (let i = 0; i < model.cells.length; i++) {
    const potential = plantPotential(model, i),
      p = life.plants[i];
    life.plants[i] = clamp(
      p +
        Math.max(0, potential - p) * 0.018 * step -
        (p > potential ? (p - potential) * 0.025 * step : 0),
    );
    const cap =
      model.cells[i] === 4
        ? 0.75
        : model.cells[i] === 3
          ? 0.6
          : model.cells[i] === 2
            ? 0.4
            : model.cells[i] === 5
              ? 0.25
              : 0.03;
    const grow =
      Math.max(0, cap - life.fauna[i]) *
      (0.004 + life.plants[i] * 0.008) *
      step;
    life.fauna[i] = clamp(life.fauna[i] + grow);
    life.plants[i] = Math.max(0, life.plants[i] - grow * 0.2);
  }
  life.revision++;
}
function worldCache(model) {
  let c = cache.get(model);
  if (!c) {
    c = { edits: -1, nav: new Map(), flows: new Map(), stamp: "" };
    cache.set(model, c);
  }
  if (c.edits !== model.edits) {
    c.edits = model.edits;
    c.nav.clear();
    c.flows.clear();
  }
  return c;
}
export function navigationFor(model, spec) {
  const c = worldCache(model),
    rule = rulesFor(spec.id),
    key = `${spec.biome}:${rule.mobility}:${rule.step}`;
  if (c.nav.has(key)) return c.nav.get(key);
  const side = Math.sqrt(model.cells.length),
    n = model.cells.length,
    mask = new Uint8Array(n),
    homeDistance = new Int16Array(n).fill(-1),
    queue = [];
  const home = { grass: 2, forest: 3, water: 4, rock: 5 }[spec.biome];
  const pass = (i) =>
    rule.mobility === "water"
      ? model.cells[i] === 4
      : rule.mobility === "shore"
        ? model.cells[i] !== 0
        : model.cells[i] !== 0 && model.cells[i] !== 4;
  for (let i = 0; i < n; i++)
    if (model.cells[i] === home) {
      mask[i] = 1;
      homeDistance[i] = 0;
      queue.push(i);
    }
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    if (homeDistance[i] >= 6) continue;
    for (const k of adjacent(i, side))
      if (
        homeDistance[k] < 0 &&
        pass(k) &&
        Math.abs(model.heights[k] - model.heights[i]) <= rule.step
      ) {
        homeDistance[k] = homeDistance[i] + 1;
        mask[k] = 1;
        queue.push(k);
      }
  }
  const component = new Int16Array(n).fill(-1);
  let group = 0;
  for (let i = 0; i < n; i++)
    if (mask[i] && component[i] < 0) {
      const patch = [i];
      component[i] = group;
      for (let q = 0; q < patch.length; q++)
        for (const k of adjacent(patch[q], side))
          if (
            mask[k] &&
            component[k] < 0 &&
            Math.abs(model.heights[k] - model.heights[patch[q]]) <= rule.step
          ) {
            component[k] = group;
            patch.push(k);
          }
      group++;
    }
  const nav = { key, mask, component, homeDistance, side, step: rule.step };
  c.nav.set(key, nav);
  return nav;
}
export function localTemperature(model, i, rule) {
  const t = model.climate?.temperature[i] ?? 22;
  // Pond water buffers cold air; fish can remain below surface ice.
  return rule.mobility === "water" ? Math.max(1, t * 0.65 + 6) : t;
}
export function dangerAt(model, i) {
  return Math.max(
    landWarning(model, i)?.kind === "sink" ? 0.7 : 0,
    model.ecology?.vents[i] ? 2 : 0,
    model.climate?.heat[i] ?? 0,
    Math.max(0, ((model.climate?.temperature[i] ?? 22) - 48) / 30),
  );
}
export function coverAt(model, i) {
  if (model.cells[i] === 3) return 1;
  const side = Math.sqrt(model.cells.length),
    leaves = adjacent(i, side).filter((n) => model.cells[n] === 3).length;
  return Math.max(
    naturalCover(model, i),
    leaves * 0.18,
    Math.min(0.55, (model.climate?.shelter[i] ?? 0) * 0.1),
  );
}
export function comfortAt(model, i, rule) {
  let t = localTemperature(model, i, rule),
    cover = coverAt(model, i);
  if (t > rule.high - 2) t -= cover * 3;
  const camp = model.environment?.camp;
  if (camp && t < rule.low) {
    const side = Math.sqrt(model.cells.length);
    if (
      Math.hypot(
        (i % side) + 0.5 - camp.x,
        Math.floor(i / side) + 0.5 - camp.z,
      ) < 2.5
    )
      t += 3;
  }
  const delta = t < rule.low ? rule.low - t : t > rule.high ? t - rule.high : 0;
  const storm = climateInfluence(model, i).storm;
  const rain =
    rule.mobility === "land"
      ? (model.environment?.rain ?? 0) * (1 - cover) * 0.2
      : 0;
  return clamp(
    1 -
      delta / 20 -
      rain -
      storm * (1 - cover) * 0.28 -
      dangerAt(model, i) * 0.7,
  );
}
export function drinkAt(model, i, rule) {
  if (model.cells[i] === 4)
    return (
      rule.mobility === "water" ||
      (rule.mobility === "shore" && (model.climate?.temperature[i] ?? 22) > -3)
    );
  const side = Math.sqrt(model.cells.length);
  if (
    adjacent(i, side).some(
      (n) => model.cells[n] === 4 && (model.climate?.temperature[n] ?? 22) > -3,
    )
  )
    return true;
  return (
    (model.environment?.rain ?? 0) > 0.45 && (model.climate?.rain[i] ?? 0) > 0.3
  );
}
export function foodAt(model, i, rule) {
  const life = ensureWorldLife(model),
    tile = model.cells[i];
  let wp = 1,
    wf = 0,
    factor = 0;
  if (rule.diet === "graze") factor = [0, 0.03, 1, 0.4, 0.7, 0.65, 0.02][tile];
  if (rule.diet === "browse") factor = [0, 0.02, 0.38, 1, 0.2, 0.2, 0.02][tile];
  if (rule.diet === "seed") {
    wp = 0.65;
    wf = 0.35;
    factor = [0, 0.03, 0.85, 1, 0.65, 0.45, 0.02][tile];
  }
  if (rule.diet === "mixed") {
    wp = 0.5;
    wf = 0.5;
    factor = [0, 0.03, 0.8, 1, 1, 0.5, 0.02][tile];
  }
  if (rule.diet === "prey") {
    wp = 0;
    wf = 1;
    factor = [0, 0.02, 0.7, 1, 1, 0.65, 0.02][tile];
  }
  if (rule.diet === "plankton") {
    wp = 0.6;
    wf = 0.4;
    factor = tile === 4 ? 1 : 0;
  }
  const plants = life.plants[i] * wp * factor,
    fauna = life.fauna[i] * wf * factor;
  return { value: plants + fauna, plants, fauna };
}
export function eatAt(model, i, rule, dt) {
  const life = ensureWorldLife(model),
    f = foodAt(model, i, rule);
  if (f.value <= 0.005) return 0;
  const bite = Math.min(0.025 * rule.metabolism * dt, f.value);
  life.plants[i] = Math.max(0, life.plants[i] - (bite * f.plants) / f.value);
  life.fauna[i] = Math.max(0, life.fauna[i] - (bite * f.fauna) / f.value);
  return bite * 4;
}
export function flowFor(model, spec, kind, target = -1) {
  const c = worldCache(model),
    nav = navigationFor(model, spec),
    rule = rulesFor(spec.id),
    life = ensureWorldLife(model);
  const stamp = `${Math.floor(model.time / 2)}:${life.edits}:${Math.floor((model.environment?.rain ?? 0) * 3)}`;
  if (c.stamp !== stamp) {
    c.stamp = stamp;
    c.flows.clear();
  }
  const key = `${nav.key}:${kind}:${kind === "food" ? rule.diet : kind === "comfort" ? rule.low + "," + rule.high : ""}:${target}`;
  if (c.flows.has(key)) return c.flows.get(key);
  const dist = new Int16Array(model.cells.length).fill(-1),
    queue = [];
  for (let i = 0; i < dist.length; i++) {
    if (!nav.mask[i] || dangerAt(model, i) > 0.55) continue;
    const sheltered =
      rule.mobility !== "land" ||
      (model.environment?.rain ?? 0) <= 0.5 ||
      coverAt(model, i) > 0.6;
    const source =
      kind === "water"
        ? drinkAt(model, i, rule)
        : kind === "food"
          ? foodAt(model, i, rule).value > 0.25
          : kind === "comfort"
            ? comfortAt(model, i, rule) > 0.84 && sheltered
            : kind === "peer"
              ? i === target
              : false;
    if (source) {
      dist[i] = 0;
      queue.push(i);
    }
  }
  for (let q = 0; q < queue.length; q++)
    for (const k of adjacent(queue[q], nav.side))
      if (
        nav.mask[k] &&
        dist[k] < 0 &&
        dangerAt(model, k) <= 0.55 &&
        Math.abs(model.heights[k] - model.heights[queue[q]]) <= rule.step
      ) {
        dist[k] = dist[queue[q]] + 1;
        queue.push(k);
      }
  c.flows.set(key, dist);
  return dist;
}
export function populationGrid(model, species) {
  const side = Math.sqrt(model.cells.length),
    bins = new Map(),
    reserved = new Map(),
    groups = new Map();
  const append = (map, key, value) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  };
  for (const a of model.animals) {
    if (a.sheltered) continue;
    append(bins, indexAt(model, a.x, a.z), a);
    if (a.move) append(reserved, indexAt(model, a.move.toX, a.move.toZ), a);
    append(groups, a.species, a);
  }
  const nearby = (map, x, z) => {
    const out = [];
    for (
      let zz = Math.max(0, Math.floor(z) - 1);
      zz <= Math.min(side - 1, Math.floor(z) + 1);
      zz++
    )
      for (
        let xx = Math.max(0, Math.floor(x) - 1);
        xx <= Math.min(side - 1, Math.floor(x) + 1);
        xx++
      )
        out.push(...(map.get(zz * side + xx) ?? []));
    return out;
  };
  const available = (a, x, z, claims = true) => {
    const r = footRadius(a.species, species[a.species]?.size);
    for (const b of nearby(bins, x, z))
      if (
        b.id !== a.id &&
        Math.hypot(b.x - x, b.z - z) <
          r + footRadius(b.species, species[b.species]?.size) - 0.035
      ) {
        if (
          !claims &&
          Math.hypot(b.x - x, b.z - z) >
            Math.hypot(b.x - a.x, b.z - a.z) + 0.00001
        )
          continue;
        return false;
      }
    if (claims)
      for (const b of nearby(reserved, x, z))
        if (
          b.id !== a.id &&
          b.move &&
          Math.hypot(b.move.toX - x, b.move.toZ - z) <
            r + footRadius(b.species, species[b.species]?.size)
        )
          return false;
    return true;
  };
  return {
    bins,
    groups,
    available,
    density(i) {
      return (bins.get(i)?.length ?? 0) + (reserved.get(i)?.length ?? 0) * 0.5;
    },
    reserve(a) {
      if (a.move) append(reserved, indexAt(model, a.move.toX, a.move.toZ), a);
    },
    moved(a, before) {
      const after = indexAt(model, a.x, a.z);
      if (before !== after) {
        const old = bins.get(before);
        if (old) {
          const n = old.indexOf(a);
          if (n >= 0) old.splice(n, 1);
        }
        append(bins, after, a);
      }
    },
  };
}
export function saveWorldLife(model) {
  const l = ensureWorldLife(model);
  return {
    version: 1,
    plants: [...l.plants],
    fauna: [...l.fauna],
    tick: l.tick,
  };
}
export function restoreWorldLife(model, data) {
  const l = ensureWorldLife(model);
  if (!data) return;
  if (
    data.version !== 1 ||
    !Number.isFinite(data.tick) ||
    data.tick < 0 ||
    data.tick > 2
  )
    throw Error("生态食物存档不正确");
  for (const key of ["plants", "fauna"]) {
    const a = data[key];
    if (
      !Array.isArray(a) ||
      a.length !== model.cells.length ||
      a.some((v) => !Number.isFinite(v) || v < 0 || v > 1)
    )
      throw Error("生态食物存档不正确");
    l[key].set(a);
  }
  l.tick = data.tick;
}
export function worldLifeReport(model) {
  const active = model.animals.filter((a) => !a.sheltered),
    count = (key) => active.filter((a) => (a.needs?.[key] ?? 1) < 0.3).length;
  const food = count("food"),
    water = count("water"),
    energy = count("energy"),
    comfort = count("comfort");
  const eating = active.filter((a) => a.activity === "eat").length,
    resting = active.filter((a) =>
      ["rest", "sleep", "shelter"].includes(a.activity),
    ).length;
  const need = water
    ? "water"
    : food
      ? "food"
      : comfort
        ? "comfort"
        : energy
          ? "rest"
          : "good";
  return {
    active: active.length,
    care: model.animals.length - active.length,
    food,
    water,
    energy,
    comfort,
    eating,
    resting,
    need,
  };
}
