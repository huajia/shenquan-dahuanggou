import { encounterIntent, encounterScore, HABITS } from "./encounters.mjs";
import { rulesFor, isBedtime, ACTIVITY_NAMES } from "./animal-rules.mjs";
import {
  ensureAnimalNeeds,
  advanceResources,
  navigationFor,
  adjacent,
  indexAt,
  foodAt,
  eatAt,
  drinkAt,
  comfortAt,
  coverAt,
  dangerAt,
  flowFor,
  populationGrid,
} from "./animal-world.mjs";
import {
  animalDestination,
  clearOfRoots,
  clearRootPath,
  safeAnimalPosition,
} from "./plant-layout.mjs";
import { natureHash } from "./ecology.mjs";
const clamp = (n) => Math.max(0, Math.min(1, n));

function beginAction(a, activity, model, duration) {
  a.activity = activity;
  a.actionUntil = model.time + duration;
  a.move = null;
  a.trail = null;
  a.wait = 0;
  a.goal = null;
}
function peerFor(model, a, nav, pop) {
  const group = pop.groups.get(a.species) ?? [],
    current = indexAt(model, a.x, a.z),
    component = nav.component[current];
  let best = null,
    distance = Infinity;
  for (const b of group) {
    if (b.id === a.id || nav.component[indexAt(model, b.x, b.z)] !== component)
      continue;
    const d = Math.hypot(a.x - b.x, a.z - b.z);
    if (d < distance) {
      best = b;
      distance = d;
    }
  }
  return best ? { actor: best, distance } : null;
}
function destinations(model, a, cell, size, pop, random) {
  const side = Math.sqrt(model.cells.length),
    candidates = [];
  for (let n = 0; n < 4; n++) {
    const p = animalDestination(
      model,
      a,
      cell,
      n === 0 ? random(model) : n & 1 ? 0.08 : 0.92,
      n === 0 ? random(model) : n & 2 ? 0.08 : 0.92,
      size,
    );
    if (p && pop.available(a, p.x, p.z)) candidates.push(p);
  }
  if (cell === indexAt(model, a.x, a.z)) {
    const x = cell % side,
      z = Math.floor(cell / side);
    for (const dx of [0.12, 0.88])
      for (const dz of [0.12, 0.88]) {
        const p = { x: x + dx, z: z + dz };
        if (
          Math.hypot(p.x - a.x, p.z - a.z) > 0.12 &&
          clearOfRoots(model, p.x, p.z, size) &&
          clearRootPath(model, a, p, size) &&
          pop.available(a, p.x, p.z)
        )
          candidates.push(p);
      }
  }
  return candidates[0] ?? null;
}
function startMove(model, a, spec, p, activity, pop, random) {
  const n = ensureAnimalNeeds(a, model.seed),
    rule = rulesFor(spec.id),
    current = indexAt(model, a.x, a.z);
  const intent = encounterIntent(model, a),
    speed = intent?.speed ?? 1;
  const distance = Math.hypot(p.x - a.x, p.z - a.z),
    excited = a.excitedUntil > model.time;
  const cold = (model.climate?.temperature[current] ?? 22) < rule.low;
  a.activity = activity;
  a.actionUntil = 0;
  a.move = {
    x: a.x,
    z: a.z,
    toX: p.x,
    toZ: p.z,
    t: 0,
    duration: Math.max(
      0.45,
      ((distance * (1.3 + random(model) * 1.1)) / (spec.pace * speed)) *
        (excited ? 0.78 : cold ? 1.25 : n.energy < 0.2 ? 1.3 : 1),
    ),
    fromHeading: a.heading,
    heading: (Math.atan2(-(p.x - a.x), p.z - a.z) / (Math.PI * 2) + 1) % 1,
  };
  pop.reserve(a);
}
export function prepareAnimalFrame(model, dt, species) {
  advanceResources(model, dt);
  const pop = populationGrid(model, species);
  model.actorLookup = new Map(model.animals.map((a) => [a.id, a]));
  const checkPlants = model.lastPlantRevision !== model.ecology.revision;
  model.lastPlantRevision = model.ecology.revision;
  return { pop, checkPlants };
}
export function advanceAnimal(model, a, spec, dt, context, random) {
  const rule = rulesFor(spec.id),
    needs = ensureAnimalNeeds(a, model.seed),
    { pop, checkPlants } = context;
  if (a.sheltered) {
    a.activity = "care";
    needs.food = Math.max(needs.food, 0.6);
    needs.water = Math.max(needs.water, 0.6);
    needs.energy = Math.max(needs.energy, 0.6);
    return;
  }
  let current = indexAt(model, a.x, a.z);
  if (checkPlants && !clearOfRoots(model, a.x, a.z, spec.size)) {
    const before = current;
    Object.assign(a, safeAnimalPosition(model, current, 0.5, 0.5, spec.size));
    a.move = null;
    pop.moved(a, before);
  }
  if (
    checkPlants &&
    a.move &&
    !clearRootPath(
      model,
      { x: a.move.x, z: a.move.z },
      { x: a.move.toX, z: a.move.toZ },
      spec.size,
    )
  )
    a.move = null;
  current = indexAt(model, a.x, a.z);
  a.habit = HABITS[a.species];
  const intent = encounterIntent(model, a);
  if (intent && a.actionUntil > model.time) {
    a.actionUntil = 0;
    a.wait = 0;
  }
  const comfort = comfortAt(model, current, rule),
    danger = dangerAt(model, current),
    night = !!model.environment?.night,
    bed = isBedtime(rule, night);
  needs.food = clamp(
    needs.food - dt * 0.0032 * rule.metabolism * (a.move ? 1.15 : 1),
  );
  needs.water = clamp(
    needs.water -
      dt *
        (rule.mobility === "water" ? 0.0006 : 0.004) *
        (1 + (1 - comfort) * 0.65),
  );
  needs.energy = clamp(needs.energy - dt * (a.move ? 0.0045 : 0.0012));
  needs.social = clamp(needs.social - dt * (rule.social ? 0.0022 : 0));
  needs.comfort = comfort;
  if (rule.mobility === "water") needs.water = 1;
  if ((danger > 0.55 || comfort < 0.16) && a.activity !== "escape") {
    a.move = null;
    a.trail = null;
    a.actionUntil = 0;
    a.wait = 0;
    a.goal = null;
    a.activity = "escape";
  }
  if (a.actionUntil > model.time) {
    if (a.activity === "eat") {
      const gain = eatAt(model, current, rule, dt);
      needs.food = clamp(needs.food + gain);
      if (gain < 0.0001 || needs.food > 0.94) a.actionUntil = 0;
    } else if (a.activity === "drink") {
      if (drinkAt(model, current, rule))
        needs.water = clamp(needs.water + dt * 0.17);
      else a.actionUntil = 0;
      if (needs.water > 0.96) a.actionUntil = 0;
    } else if (["rest", "sleep", "shelter"].includes(a.activity)) {
      needs.energy = clamp(
        needs.energy + dt * (a.activity === "sleep" ? 0.035 : 0.025),
      );
      if (
        (a.activity === "sleep" && !bed) ||
        (a.activity === "rest" && needs.energy > 0.9)
      )
        a.actionUntil = 0;
    } else if (a.activity === "social")
      needs.social = clamp(needs.social + dt * 0.09);
    if (danger <= 0.55 && comfort >= 0.16 && a.actionUntil > model.time) return;
  }
  const nav = navigationFor(model, spec);
  if (a.move) {
    const m = a.move,
      target = indexAt(model, m.toX, m.toZ);
    if (
      !nav.mask[target] ||
      Math.abs(model.heights[target] - model.heights[current]) > rule.step ||
      (dangerAt(model, target) > 0.55 && dangerAt(model, target) >= danger)
    ) {
      a.move = null;
      a.wait = 0;
      return;
    }
    const next = Math.min(1, m.t + dt / m.duration),
      x = m.x + (m.toX - m.x) * next,
      z = m.z + (m.toZ - m.z) * next;
    if (!pop.available(a, x, z, false)) {
      a.blocked = (a.blocked ?? 0) + dt;
      if (a.blocked > 1.8) {
        a.move = null;
        a.blocked = 0;
        a.wait = 0.15 + (a.id % 5) * 0.1;
        a.activity = "wait";
      }
      return;
    }
    a.blocked = 0;
    m.t = next;
    a.x = x;
    a.z = z;
    pop.moved(a, current);
    const d = ((m.heading - m.fromHeading + 1.5) % 1) - 0.5;
    a.heading = (m.fromHeading + d * Math.min(1, next * 3) + 1) % 1;
    a.phase = (a.phase + dt * spec.pace) % 1;
    if (next === 1) {
      a.move = null;
      a.wait = a.trail?.length ? 0.1 : 0.25 + (a.id % 7) * 0.09;
    }
    return;
  }
  if (a.wait > 0) {
    a.wait -= dt;
    return;
  }
  a.actionUntil = 0;
  const peer = rule.social ? peerFor(model, a, nav, pop) : null;
  const threat = danger > 0.24 || comfort < 0.5;
  let kind = "roam",
    activity = "roam",
    flow = null,
    target = -1;
  if (intent) {
    kind = intent.kind;
    activity =
      kind === "flee" ? "flee" : a.activity === "stalk" ? "stalk" : "chase";
  } else if (threat) {
    kind = "comfort";
    activity = danger > 0.24 ? "escape" : "seek-shelter";
  } else if (a.trail?.length && a.excitedUntil > model.time) {
    activity = "roam";
    kind = "trail";
  } else if (needs.water < 0.42 && rule.mobility !== "water") {
    kind = "water";
    activity = "seek-water";
  } else if (needs.food < 0.4) {
    kind = "food";
    activity = "seek-food";
  } else if (
    (bed && needs.food > 0.15 && needs.water > 0.15) ||
    needs.energy < 0.28
  ) {
    kind = "rest";
    activity = "seek-rest";
  } else if (rule.mobility === "land" && (model.environment?.rain ?? 0) > 0.5) {
    kind = "comfort";
    activity = "seek-shelter";
  } else if (rule.social && needs.social < 0.48 && peer) {
    kind = "peer";
    activity = "approach";
    target = indexAt(model, peer.actor.x, peer.actor.z);
  }
  if (kind === "water" && drinkAt(model, current, rule)) {
    beginAction(a, "drink", model, 5);
    return;
  }
  if (kind === "food" && foodAt(model, current, rule).value > 0.12) {
    beginAction(a, "eat", model, 7);
    return;
  }
  if (kind === "rest") {
    if (
      comfort > 0.6 &&
      (coverAt(model, current) > 0.15 ||
        rule.mobility !== "land" ||
        a.restSearch > 2)
    ) {
      beginAction(a, bed ? "sleep" : "rest", model, bed ? 18 : 10);
      a.restSearch = 0;
      return;
    }
    a.restSearch = (a.restSearch ?? 0) + 1;
    kind = "comfort";
  }
  if (
    kind === "comfort" &&
    comfort > 0.82 &&
    danger < 0.08 &&
    (!((model.environment?.rain ?? 0) > 0.5) || coverAt(model, current) > 0.6)
  ) {
    beginAction(a, bed ? "sleep" : "shelter", model, bed ? 18 : 8);
    return;
  }
  if (kind === "peer" && peer.distance < 2.1) {
    beginAction(a, "social", model, 4);
    return;
  }
  if (["water", "food", "comfort", "peer"].includes(kind))
    flow = flowFor(model, spec, kind, target);
  const valid = adjacent(current, nav.side).filter(
    (n) =>
      nav.mask[n] &&
      Math.abs(model.heights[n] - model.heights[current]) <= rule.step,
  );
  const safe = valid.filter(
    (n) => dangerAt(model, n) <= 0.55 || dangerAt(model, n) < danger - 0.04,
  );
  let candidates = safe;
  let trailTarget = a.trail?.[0];
  if (kind === "trail" && safe.includes(trailTarget))
    candidates = [trailTarget, ...safe.filter((i) => i !== trailTarget)];
  else if (kind === "trail") {
    a.trail = null;
    kind = "roam";
  }
  const rank = (i) => {
    let score =
      comfortAt(model, i, rule) * 2 -
      dangerAt(model, i) * 12 -
      pop.density(i) * 1.4;
    if (intent) score += encounterScore(model, a, i, intent);
    if (kind === "roam" && a.territory)
      score -=
        Math.hypot(
          (i % nav.side) + 0.5 - a.territory.x,
          Math.floor(i / nav.side) + 0.5 - a.territory.z,
        ) * 0.5;
    if (flow) {
      const d = flow[i];
      score += d >= 0 ? 20 - d * 1.5 : -15;
    }
    if (kind === "roam") {
      score -= Math.min(6, nav.homeDistance[i]) * 0.5;
      score += (natureHash(i, a.id + Math.floor(model.time / 9)) % 100) / 80;
    }
    if (kind === "comfort") score += coverAt(model, i) * 2;
    const peers = pop.groups.get(a.species) ?? [];
    if (rule.social && kind === "roam" && peers.length > 1) {
      const b = peers[a.id % peers.length];
      if (b.id !== a.id)
        score -=
          Math.hypot(
            (i % nav.side) + 0.5 - b.x,
            Math.floor(i / nav.side) + 0.5 - b.z,
          ) * 0.15;
    }
    return score;
  };
  if (kind !== "trail") candidates.sort((a, b) => rank(b) - rank(a) || a - b);
  // Shorten the last step: stop at the dry bank, never march into the pond.
  if (
    kind === "water" &&
    flow?.[current] === 0 &&
    drinkAt(model, current, rule)
  ) {
    beginAction(a, "drink", model, 5);
    return;
  }
  if (kind === "roam" && night && rule.active === "day") {
    beginAction(a, "sleep", model, 18);
    return;
  }
  if (
    kind === "roam" &&
    needs.food > 0.5 &&
    needs.water > 0.5 &&
    natureHash(a.id, Math.floor(model.time / 8)) % 13 === 0
  ) {
    const i = current,
      tile = model.cells[i],
      cover = coverAt(model, i);
    const fitting =
      rule.mobility === "water"
        ? tile === 4
        : ["elephant", "capy", "duck"].includes(a.species)
          ? drinkAt(model, i, rule)
          : ["tortoise", "komodo", "goat"].includes(a.species)
            ? tile === 5
            : a.species === "rabbit"
              ? cover > 0.3
              : a.species === "giraffe"
                ? cover > 0.1
                : rule.social > 0 || tile === 3;
    if (fitting) {
      beginAction(a, "habit", model, 4 + (a.id % 4));
      return;
    }
  }
  for (const next of candidates) {
    const p = destinations(model, a, next, spec.size, pop, random);
    if (!p) continue;
    if (kind === "trail" && next === trailTarget) a.trail.shift();
    a.goal = { kind, cell: flow ? next : null };
    startMove(model, a, spec, p, activity, pop, random);
    return;
  }
  // A different spot in the current integer cell can clear a planted root or
  // make room for a neighbour; do not turn congestion into teleportation.
  const local =
    danger > 0.55
      ? null
      : destinations(model, a, current, spec.size, pop, random);
  if (local) {
    startMove(model, a, spec, local, activity, pop, random);
    return;
  }
  a.activity = threat ? "escape" : "wait";
  a.wait = 0.6 + (a.id % 5) * 0.2;
}
export function animalStatus(model, a) {
  const n = ensureAnimalNeeds(a, model.seed),
    rule = rulesFor(a.species),
    i = indexAt(model, a.x, a.z);
  let advice = "环境不错，可以继续观察它的日常。";
  if (a.sheltered) advice = "补回它喜欢的栖地，居民会回到园里。";
  else if (dangerAt(model, i) > 0.25)
    advice = "它正在远离热源；降低火山或留出安全通道。";
  else if (n.comfort < 0.5) advice = "附近冷暖不合适，增加林荫或调节环境温度。";
  else if (n.water < 0.35)
    advice = "在连通陆地旁挖一口水塘，留出能走到的岸边。";
  else if (n.food < 0.35)
    advice = "连片草地与林地能恢复食物，给栖地留些生长空间。";
  else if (n.energy < 0.3) advice = "它需要一处安静、舒适的地方歇息。";
  let activity =
    a.activity === "habit"
      ? HABITS[a.species]
      : (ACTIVITY_NAMES[a.sheltered ? "care" : a.activity] ??
        ACTIVITY_NAMES.roam);
  if (!a.sheltered && a.activity === "roam" && model.cells[i] === 4)
    activity = "水中巡游";
  return {
    activity,
    advice,
    habit: HABITS[a.species],
    needs: n,
    rule,
    temperature: Math.round((model.climate?.temperature[i] ?? 22) * 10) / 10,
  };
}
