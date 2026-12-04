import { rulesFor } from "./animal-rules.mjs";
import { indexAt, navigationFor, adjacent, coverAt } from "./animal-world.mjs";
import { ensureCycle, recordWorld } from "./world-cycle.mjs";
import { natureHash } from "./ecology.mjs";
export const HUNTING = {
  tiger: {
    prey: ["deer", "zebra", "rabbit", "sheep", "alpaca"],
    range: 5.5,
    speed: 1.6,
  },
  alligator: { prey: ["duck", "frog", "koi", "capy"], range: 3.4, speed: 1.6 },
  komodo: { prey: ["chicken", "rabbit"], range: 3.7, speed: 1.35 },
};
export const ESCAPE_SPEED = {
  deer: 2.05,
  zebra: 1.85,
  rabbit: 1.9,
  goat: 1.8,
  duck: 1.65,
  chicken: 1.6,
  capy: 1.35,
  sheep: 1.4,
  alpaca: 1.5,
  koi: 1.85,
  frog: 1.9,
};
export const HABITS = {
  rabbit: "灌丛藏身",
  chicken: "刨地觅食",
  sheep: "结群啃草",
  deer: "轮流警戒",
  alpaca: "结伴放牧",
  zebra: "结群警戒",
  giraffe: "林缘采叶",
  elephant: "岸边泥浴",
  goat: "登高望远",
  tortoise: "暖石晒背",
  "burrowing-owl": "夜间巡猎",
  komodo: "伏地潜猎",
  panda: "林间采果",
  peafowl: "林缘理羽",
  "ring-tailed-lemur": "同伴梳毛",
  "giant-panda": "竹林慢食",
  bear: "林地翻找",
  tiger: "领地巡视",
  duck: "岸边理羽",
  koi: "鱼群巡游",
  capy: "水边泡澡",
  frog: "湿地伏虫",
  axolotl: "水底觅食",
  alligator: "水岸伏击",
};
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export function encounters(model, dt, species) {
  const w = ensureCycle(model);
  model.encounterTick = (model.encounterTick ?? 0) + dt;
  model.encounterClouds = (model.encounterClouds ?? []).filter(
    (c) => c.until > model.time,
  );
  if (model.encounterTick < 0.5) return false;
  model.encounterTick = 0;
  const living = model.animals.filter((a) => !a.sheltered),
    lookup = new Map(living.map((a) => [a.id, a])),
    counts = {};
  for (const a of living) counts[a.species] = (counts[a.species] ?? 0) + 1;
  // Spatial bins bound checks to the few cells around a waterhole or territory.
  const bins = new Map(),
    side = Math.sqrt(model.cells.length);
  for (const a of living) {
    const i = indexAt(model, a.x, a.z);
    if (!bins.has(i)) bins.set(i, []);
    bins.get(i).push(a);
  }
  const nearby = (a, r) => {
    const out = [];
    for (
      let z = Math.max(0, Math.floor(a.z - r));
      z <= Math.min(side - 1, Math.floor(a.z + r));
      z++
    )
      for (
        let x = Math.max(0, Math.floor(a.x - r));
        x <= Math.min(side - 1, Math.floor(a.x + r));
        x++
      )
        for (const b of bins.get(z * side + x) ?? [])
          if (b.id !== a.id && distance(a, b) < r) out.push(b);
    return out;
  };
  let changed = false;
  const eaten = new Set();
  for (const a of living) {
    const config = HUNTING[a.species];
    a.habit = HABITS[a.species];
    if (a.fearUntil > model.time && !lookup.has(a.fleeFrom)) {
      a.fearUntil = 0;
      a.fleeFrom = null;
    }
    if (!config) continue;
    a.territory ??= { x: a.x, z: a.z };
    if ((a.huntCooldown ?? 0) > model.time) {
      a.huntTarget = null;
      continue;
    }
    let target = lookup.get(a.huntTarget);
    if (
      target &&
      (eaten.has(target.id) ||
        distance(a, target) > 8 ||
        model.time - (a.huntStarted ?? 0) > 16)
    ) {
      a.huntTarget = null;
      a.huntCooldown = model.time + 24;
      target = null;
    }
    if (!target && a.needs.food < 0.48 && (a.huntCooldown ?? 0) <= model.time) {
      const nav = navigationFor(model, species[a.species]);
      target = nearby(a, config.range)
        .filter(
          (b) =>
            config.prey.includes(b.species) &&
            (b.juvenileUntil ?? 0) <= model.time &&
            counts[b.species] > 2 &&
            !eaten.has(b.id) &&
            nav.mask[indexAt(model, b.x, b.z)] &&
            Math.abs(
              model.heights[indexAt(model, b.x, b.z)] -
                model.heights[indexAt(model, a.x, a.z)],
            ) <= rulesFor(a.species).step,
        )
        .sort((b, c) => distance(a, b) - distance(a, c))[0];
      if (target) {
        a.huntTarget = target.id;
        a.huntStarted = model.time;
        a.move = null;
        a.actionUntil = 0;
        a.wait = 0;
        a.activity = "stalk";
        recordWorld(
          model,
          `${species[a.species].name}在水草与林缘间开始潜猎。`,
          "hunt",
        );
      }
    }
    if (target) {
      const d = distance(a, target),
        cover = coverAt(model, indexAt(model, a.x, a.z)),
        detect = d < 2.7 - cover * 0.9 || a.activity === "chase";
      if (detect) {
        for (const b of nearby(target, 3).concat(target))
          if (config.prey.includes(b.species)) {
            b.fleeFrom = a.id;
            b.fearUntil = model.time + 7;
            b.actionUntil = 0;
            b.wait = 0;
            if (b.activity !== "flee") b.move = null;
            b.activity = "flee";
          }
        a.activity = "chase";
      }
      if (d < 0.62 && (target.invulnerableUntil ?? 0) < model.time) {
        model.encounterClouds.push({
          x: (a.x + target.x) / 2,
          z: (a.z + target.z) / 2,
          until: model.time + 2.4,
          kind: "hunt",
        });
        model.encounterClouds = model.encounterClouds.slice(-8);
        const caught =
          natureHash(a.id + target.id, Math.floor(model.time / 17)) % 100 <
          (target.species === "deer"
            ? 35
            : target.species === "zebra"
              ? 40
              : 65);
        a.huntTarget = null;
        a.huntCooldown = model.time + (caught ? 95 : 36);
        target.invulnerableUntil = model.time + 35;
        if (caught && counts[target.species] > 2) {
          eaten.add(target.id);
          counts[target.species]--;
          a.needs.food = Math.min(1, a.needs.food + 0.65);
          a.needs.energy = Math.max(0.25, a.needs.energy - 0.12);
          w.hunts++;
          w.recovery[target.species] = w.elapsed + 120;
          recordWorld(
            model,
            `${species[a.species].name}捕获了${species[target.species].name}，族群将慢慢补充。`,
            "hunt",
          );
          changed = true;
        } else {
          target.fearUntil = model.time + 9;
          target.fleeFrom = a.id;
          recordWorld(
            model,
            `${species[target.species].name}挣脱追逐，冲向了安全的地方。`,
            "escape",
          );
        }
      }
    } else if (a.species === "tiger" && a.needs.food > 0.5) {
      const rival = nearby(a, 1.05).find(
        (b) =>
          b.species === a.species &&
          b.id > a.id &&
          (b.territoryCooldown ?? 0) < model.time,
      );
      if (rival && (a.territoryCooldown ?? 0) < model.time) {
        const loser = a.needs.energy >= rival.needs.energy ? rival : a,
          winner = loser === a ? rival : a;
        loser.fleeFrom = winner.id;
        loser.fearUntil = model.time + 8;
        loser.move = null;
        loser.actionUntil = 0;
        a.territoryCooldown = rival.territoryCooldown = model.time + 100;
        model.encounterClouds.push({
          x: a.x,
          z: a.z,
          until: model.time + 2,
          kind: "territory",
        });
        recordWorld(
          model,
          "两只老虎短暂争夺领地，体力较弱的一方退让。",
          "territory",
        );
      }
    }
  }
  if (eaten.size) model.animals = model.animals.filter((a) => !eaten.has(a.id));
  return changed;
}
export function encounterIntent(model, a) {
  const source =
    a.fearUntil > model.time
      ? (model.actorLookup?.get(a.fleeFrom) ??
        model.animals.find((b) => b.id === a.fleeFrom))
      : null;
  if (source)
    return { kind: "flee", source, speed: ESCAPE_SPEED[a.species] ?? 1.4 };
  const prey = a.huntTarget
    ? (model.actorLookup?.get(a.huntTarget) ??
      model.animals.find((b) => b.id === a.huntTarget))
    : null;
  if (prey)
    return {
      kind: "hunt",
      source: prey,
      speed: distance(a, prey) < 3 ? HUNTING[a.species].speed : 0.65,
    };
  return null;
}
export function encounterScore(model, a, i, intent) {
  const side = Math.sqrt(model.cells.length),
    p = { x: (i % side) + 0.5, z: Math.floor(i / side) + 0.5 },
    d = distance(p, intent.source);
  return intent.kind === "flee" ? d * 4 + coverAt(model, i) * 1.5 : -d * 5;
}
