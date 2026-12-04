import test from "node:test";
import assert from "node:assert/strict";
import {
  createModel,
  advance,
  analyse,
  paint,
  snapshot,
  restore,
  SIDE,
  TOTAL,
  TILE,
  BY_ID,
} from "../src/habitat/model.mjs";
import { ensureEcology, climateFields } from "../src/habitat/ecology.mjs";
import {
  ensureAnimalNeeds,
  ensureWorldLife,
  foodAt,
  flowFor,
  coverAt,
  dangerAt,
  worldLifeReport,
} from "../src/habitat/animal-world.mjs";
import { rulesFor, footRadius } from "../src/habitat/animal-rules.mjs";
import { safeAnimalPosition } from "../src/habitat/plant-layout.mjs";

function island() {
  const m = createModel(21, { height: new Uint8Array(TOTAL).fill(1) });
  m.animals = [];
  m.discovered = [];
  m.nextId = 1;
  m.arrivalIn = 1e9;
  return m;
}
const rect = (x, z, w, h) =>
  Array.from(
    { length: w * h },
    (_, n) => (z + Math.floor(n / w)) * SIDE + x + (n % w),
  );
function add(m, species, x, z, needs = {}) {
  const spec = BY_ID[species],
    p = safeAnimalPosition(
      m,
      Math.floor(z) * SIDE + Math.floor(x),
      x % 1,
      z % 1,
      spec.size,
    );
  const a = {
    id: m.nextId++,
    species,
    ...p,
    coat: 0,
    heading: 0,
    phase: 0,
    wait: 0,
    move: null,
    sheltered: false,
    arrived: 0,
  };
  ensureAnimalNeeds(a, m.seed);
  Object.assign(
    a.needs,
    { food: 0.85, water: 0.85, energy: 0.85, social: 0.85 },
    needs,
  );
  m.animals.push(a);
  if (!m.discovered.includes(species)) m.discovered.push(species);
  analyse(m);
  return a;
}
function run(m, seconds, inspect = () => {}) {
  for (let t = 0; t < seconds; t += 0.1) {
    advance(m, 0.1);
    inspect(m);
  }
}

test("a thirsty land animal reaches a connected bank, drinks and restores water without walking into the pond", () => {
  const m = island();
  paint(m, rect(8, 15, 12, 8), "grass");
  paint(m, rect(20, 15, 3, 8), "water");
  m.arrivalIn = 1e9;
  const a = add(m, "rabbit", 14.5, 18.5, { water: 0.08 });
  let drank = false,
    closest = Infinity;
  run(m, 65, () => {
    assert.notEqual(
      m.cells[Math.floor(a.z) * SIDE + Math.floor(a.x)],
      TILE.water,
    );
    if (a.activity === "drink") drank = true;
    closest = Math.min(closest, Math.abs(a.x - 20));
  });
  assert.ok(drank);
  assert.ok(closest < 1.2);
  assert.ok(a.needs.water > 0.5);
});
test("water seeking respects cliffs and disconnected routes instead of granting distant water", () => {
  const m = island();
  paint(m, rect(8, 12, 10, 12), "grass");
  paint(m, rect(20, 12, 3, 12), "water");
  for (let z = 0; z < SIDE; z++) m.heights[z * SIDE + 18] = 9;
  m.edits++;
  analyse(m);
  climateFields(m);
  m.arrivalIn = 1e9;
  const a = add(m, "rabbit", 15.5, 17.5, { water: 0.05 });
  assert.equal(flowFor(m, BY_ID.rabbit, "water")[17 * SIDE + 15], -1);
  run(m, 40);
  assert.notEqual(a.activity, "drink");
  assert.ok(a.x < 18);
  assert.ok(a.needs.water < 0.1);
  assert.equal(worldLifeReport(m).need, "water");
});
test("fish seek food only through their own water component, even when another pond is richer", () => {
  const m = island();
  paint(m, rect(8, 8, 7, 7), "water");
  paint(m, rect(30, 30, 8, 8), "water");
  m.arrivalIn = 1e9;
  const a = add(m, "koi", 11.5, 11.5, { food: 0.08 });
  let ate = false;
  run(m, 85, () => {
    assert.equal(m.cells[Math.floor(a.z) * SIDE + Math.floor(a.x)], TILE.water);
    assert.ok(a.x < 16 && a.z < 16);
    ate ||= a.activity === "eat";
  });
  assert.ok(ate);
  assert.equal(a.needs.water, 1);
});
test("feeding consumes the right shared resource and vegetation recovers after the animal leaves", () => {
  const m = island();
  paint(m, rect(9, 9, 12, 10), "grass");
  m.arrivalIn = 1e9;
  const a = add(m, "sheep", 14.5, 14.5, { food: 0.1 }),
    i = Math.floor(a.z) * SIDE + Math.floor(a.x),
    life = ensureWorldLife(m),
    before = life.plants[i];
  let ate = false;
  run(m, 6, () => (ate ||= a.activity === "eat"));
  assert.ok(ate);
  assert.ok(a.needs.food > 0.3);
  assert.ok(life.plants[i] < before - 0.04);
  const eaten = life.plants[i];
  m.animals = [];
  run(m, 100);
  assert.ok(life.plants[i] > eaten + 0.04);
});
test("food sources differ by diet; carnivore fauna and leaf resources are independently consumed", () => {
  const m = island();
  paint(m, rect(10, 10, 12, 12), "forest");
  m.arrivalIn = 1e9;
  const a = add(m, "tiger", 15.5, 15.5, { food: 0.05 });
  m.environment = { night: true };
  const i = Math.floor(a.z) * SIDE + Math.floor(a.x),
    life = ensureWorldLife(m),
    fauna = life.fauna[i],
    plants = life.plants[i];
  assert.ok(foodAt(m, i, rulesFor("tiger")).fauna > 0);
  run(m, 5);
  assert.ok(life.fauna[i] < fauna - 0.02);
  assert.ok(life.plants[i] > plants - 0.02);
  assert.ok(a.needs.food > 0.2);
});
test("tired residents regain energy and different day/night schedules remain distinct", () => {
  const m = island();
  paint(m, rect(10, 10, 18, 14), "forest");
  m.arrivalIn = 1e9;
  m.environment = { night: true };
  const deer = add(m, "deer", 14.5, 14.5, { energy: 0.25 }),
    tiger = add(m, "tiger", 23.5, 18.5);
  let slept = false,
    nightWalk = false;
  run(m, 24, () => {
    slept ||= deer.activity === "sleep";
    nightWalk ||= !!tiger.move;
  });
  assert.ok(slept);
  assert.ok(deer.needs.energy > 0.5);
  assert.ok(nightWalk);
  m.environment = { night: false };
  tiger.wait = 0;
  tiger.actionUntil = 0;
  run(m, 15);
  assert.equal(tiger.activity, "sleep");
});
test("residents leave volcanic heat along valid steps and stop using a newly dangerous destination", () => {
  const m = island();
  paint(m, rect(8, 8, 18, 16), "grass");
  m.arrivalIn = 1e9;
  const a = add(m, "rabbit", 16.5, 16.5),
    e = ensureEcology(m),
    i = Math.floor(a.z) * SIDE + Math.floor(a.x);
  e.vents[i] = 1;
  e.revision++;
  climateFields(m);
  const original = dangerAt(m, i);
  let escaped = false;
  run(m, 50, () => {
    escaped ||= a.activity === "escape";
    if (a.move)
      assert.ok(
        !e.vents[Math.floor(a.move.toZ) * SIDE + Math.floor(a.move.toX)],
      );
  });
  assert.ok(escaped);
  assert.ok(
    dangerAt(m, Math.floor(a.z) * SIDE + Math.floor(a.x)) < original - 0.3,
  );
});
test("social animals approach companions while neighbours preserve space on their continuous paths", () => {
  const m = island();
  paint(m, rect(9, 9, 18, 12), "grass");
  m.arrivalIn = 1e9;
  const a = add(m, "sheep", 12.5, 15.5, { social: 0.1 }),
    b = add(m, "sheep", 23.5, 15.5, { social: 0.1 });
  const start = Math.hypot(a.x - b.x, a.z - b.z);
  let social = false,
    moving = 0;
  run(m, 65, () => {
    moving += Number(!!a.move) + Number(!!b.move);
    social ||= a.activity === "social" || b.activity === "social";
    assert.ok(
      Math.hypot(a.x - b.x, a.z - b.z) >= footRadius("sheep", 1.02) * 2 - 0.04,
    );
  });
  assert.ok(social);
  assert.ok(moving > 100);
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < start - 2);
});
test("rain drives land animals toward actual tree cover while clearing the rain releases them again", () => {
  const m = island();
  paint(m, rect(8, 8, 14, 14), "grass");
  paint(m, rect(22, 8, 6, 14), "forest");
  m.arrivalIn = 1e9;
  const a = add(m, "deer", 18.5, 14.5);
  m.environment = { rain: 0.85, night: false };
  let sheltered = false;
  run(m, 55, () => {
    if (a.activity === "shelter") {
      assert.ok(coverAt(m, Math.floor(a.z) * SIDE + Math.floor(a.x)) > 0.6);
      sheltered = true;
    }
  });
  assert.ok(sheltered);
  m.environment = { rain: 0, night: false };
  run(m, 15);
  assert.notEqual(a.activity, "shelter");
});
test("needs and depleted resources persist across save/reload without sharing arrays, and old saves migrate", () => {
  const m = island();
  paint(m, rect(9, 9, 12, 12), "grass");
  m.arrivalIn = 1e9;
  const a = add(m, "rabbit", 14.5, 14.5, { food: 0.1 });
  run(m, 8);
  const saved = snapshot(m),
    loaded = restore(saved);
  assert.deepEqual(loaded.animals[0].needs, saved.animals[0].needs);
  assert.deepEqual([...loaded.worldLife.plants], saved.worldLife.plants);
  loaded.animals[0].needs.food = 0.01;
  loaded.worldLife.plants[10] = 0.02;
  assert.notEqual(saved.animals[0].needs.food, 0.01);
  assert.notEqual(saved.worldLife.plants[10], 0.02);
  const old = structuredClone(saved);
  delete old.worldLife;
  for (const a of old.animals) {
    delete a.needs;
    delete a.activity;
    delete a.actionUntil;
  }
  assert.ok(restore(old).animals.every((a) => a.needs));
  const bad = structuredClone(saved);
  bad.animals[0].needs.water = NaN;
  assert.throws(() => restore(bad));
  bad.animals[0].needs.water = 0.5;
  bad.worldLife.fauna[0] = 2;
  assert.throws(() => restore(bad));
});
