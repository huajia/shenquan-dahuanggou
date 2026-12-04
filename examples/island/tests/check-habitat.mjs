import test from "node:test";
import assert from "node:assert/strict";
import {
  createModel,
  advance,
  paint,
  brushCells,
  snapshot,
  restore,
  TILE,
  SIDE,
  TOTAL,
  SPECIES,
  HERD_LIMIT,
  MAX_RESIDENTS,
  cellAt,
} from "../src/habitat/model.mjs";
import {
  ensureEcology,
  climateFields,
  advanceEcology,
  plantStage,
  sampleClimate,
} from "../src/habitat/ecology.mjs";
import { surfaceHeight, elevationGrid } from "../src/habitat/topography.mjs";
import { rulesFor } from "../src/habitat/animal-rules.mjs";
import { navigationFor } from "../src/habitat/animal-world.mjs";

const flat = () => createModel(21, { height: new Uint8Array(TOTAL).fill(1) });
const rectangle = (x, z, w, h) =>
  Array.from(
    { length: w * h },
    (_, n) => (z + Math.floor(n / w)) * SIDE + x + (n % w),
  );
const run = (model, seconds) => {
  for (let t = 0; t < seconds; t += 0.1) advance(model, 0.1);
};
const status = (model, id) => model.habitats.find((h) => h.id === id);
test("same seed and actions yield the same residents and six persistent coats", () => {
  const a = flat(),
    b = flat();
  paint(a, rectangle(15, 20, 21, 20), "grass");
  paint(b, rectangle(15, 20, 21, 20), "grass");
  run(a, 180);
  run(b, 180);
  assert.deepEqual(snapshot(a), snapshot(b));
  const rabbits = a.animals.filter((a) => a.species === "rabbit");
  assert.ok(rabbits.length > 6);
  assert.ok(rabbits.length <= status(a, "rabbit").capacity);
  assert.equal(new Set(rabbits.map((a) => a.coat)).size, 6);
});
test("separate pond fragments cannot unlock a species that needs a connected pond", () => {
  const model = flat();
  paint(model, rectangle(6, 6, 3, 3), "water");
  paint(model, rectangle(11, 6, 3, 3), "water");
  assert.equal(model.analysis.area.water, 18);
  assert.equal(status(model, "duck").eligible, false);
  paint(model, rectangle(9, 7, 2, 1), "water");
  assert.equal(status(model, "duck").eligible, true);
});
test("movement stays within the right connected habitat after an edit", () => {
  const model = flat();
  paint(model, rectangle(8, 8, 9, 9), "water");
  run(model, 55);
  paint(model, rectangle(12, 8, 1, 9), "bare");
  run(model, 100);
  for (const actor of model.animals.filter(
    (a) => a.species === "koi" && !a.sheltered,
  ))
    assert.equal(
      model.cells[Math.floor(actor.z) * SIDE + Math.floor(actor.x)],
      TILE.water,
    );
});
test("removing a pond puts its residents in care; restoring it returns the same animals", () => {
  const model = flat(),
    pond = rectangle(8, 8, 7, 7);
  paint(model, pond, "water");
  run(model, 45);
  const fish = model.animals.filter((a) => a.species === "koi");
  assert.ok(fish.length > 0);
  const ids = fish.map((a) => a.id);
  paint(model, pond, "grass");
  assert.ok(
    ids.every((id) => model.animals.find((a) => a.id === id).sheltered),
  );
  paint(model, pond, "water");
  assert.ok(
    ids.every((id) => !model.animals.find((a) => a.id === id).sheltered),
  );
});
test("save, reload, undo and redo preserve habitat and identities without shared mutable data", () => {
  const model = flat(),
    before = snapshot(model);
  paint(model, rectangle(9, 9, 7, 7), "forest");
  run(model, 24);
  const after = JSON.parse(JSON.stringify(snapshot(model))),
    loaded = restore(after);
  assert.deepEqual([...loaded.cells], after.cells);
  assert.deepEqual(
    loaded.animals.map((a) => [a.id, a.species, a.coat]),
    after.animals.map((a) => [a.id, a.species, a.coat]),
  );
  assert.deepEqual([...restore(before).cells], before.cells);
  paint(loaded, rectangle(9, 9, 7, 7), "water");
  assert.deepEqual(after.cells, snapshot(model).cells);
  assert.equal(restore(after).analysis.area.forest, 58);
});
test("corrupt and inconsistent saves are refused", () => {
  const saved = snapshot(flat());
  assert.throws(() => restore({ ...saved, cells: [] }));
  assert.throws(() =>
    restore({ ...saved, animals: [...saved.animals, { ...saved.animals[0] }] }),
  );
  assert.throws(() =>
    restore({
      ...saved,
      animals: [{ ...saved.animals[0], species: "unknown" }],
    }),
  );
  assert.throws(() =>
    restore({ ...saved, animals: [{ ...saved.animals[0], x: Infinity }] }),
  );
  assert.throws(() => restore({ ...saved, nextId: 1 }));
});
test("all first-slice species are reachable; an elephant also needs forest", () => {
  const model = flat();
  paint(model, rectangle(4, 4, 20, 21), "grass");
  paint(model, rectangle(26, 4, 17, 18), "forest");
  paint(model, rectangle(4, 27, 20, 16), "water");
  paint(model, rectangle(27, 27, 16, 16), "rock");
  assert.ok(SPECIES.every((spec) => status(model, spec.id).eligible));
  run(model, 500);
  assert.equal(model.discovered.length, SPECIES.length);
  assert.ok(model.animals.length <= MAX_RESIDENTS);
  for (const actor of model.animals) assert.ok(!actor.sheltered);
  paint(model, rectangle(26, 4, 17, 18), "bare");
  assert.equal(status(model, "elephant").eligible, false);
});
test("brush ignores the protected sea border and accepts only real edits", () => {
  const model = createModel(),
    before = snapshot(model);
  assert.deepEqual(brushCells(-3, -3), []);
  assert.equal(paint(model, [0, -1, TOTAL, NaN], "water"), 0);
  assert.equal(paint(model, [0], "bogus"), 0);
  assert.deepEqual(snapshot(model), before);
});
test("expanded herds survive reload with identities and six coats; over-cap saves are rejected", () => {
  const model = flat();
  paint(model, rectangle(4, 4, 39, 39), "grass");
  run(model, 900);
  assert.ok(status(model, "rabbit").capacity < HERD_LIMIT);
  assert.ok(
    model.habitats
      .filter((h) =>
        [
          "rabbit",
          "chicken",
          "sheep",
          "deer",
          "alpaca",
          "zebra",
          "giraffe",
          "elephant",
        ].includes(h.id),
      )
      .reduce((n, h) => n + h.capacity, 0) <=
      model.density.budgets.grass.capacity,
  );
  const saved = snapshot(model),
    loaded = restore(JSON.parse(JSON.stringify(saved)));
  assert.ok(saved.animals.length > 60);
  assert.deepEqual(
    loaded.animals.map((a) => [a.id, a.species, a.coat]),
    saved.animals.map((a) => [a.id, a.species, a.coat]),
  );
  const rabbit = saved.animals.find((a) => a.species === "rabbit");
  const invalid = {
    ...saved,
    animals: Array.from({ length: HERD_LIMIT + 1 }, (_, n) => ({
      ...rabbit,
      id: n + 1,
    })),
    nextId: HERD_LIMIT + 2,
  };
  assert.throws(() => restore(invalid));
});
test("nearby water residents use a real path into an expanded pond and never cross the bank", () => {
  const model = flat();
  paint(model, rectangle(8, 8, 9, 9), "water");
  run(model, 70);
  const added = rectangle(17, 11, 3, 3);
  paint(model, added, "water");
  const reacting = model.animals.filter((a) => a.trail?.length);
  assert.ok(reacting.length > 0);
  for (const a of reacting) {
    assert.ok(a.trail.some((i) => added.includes(i)));
    assert.ok(a.trail.every((i) => model.cells[i] === TILE.water));
  }
  let visited = false;
  for (let n = 0; n < 400; n++) {
    advance(model, 0.1);
    for (const a of reacting) {
      if (rulesFor(a.species).mobility === "water")
        assert.equal(model.cells[cellAt(a.x, a.z)], TILE.water);
      else
        assert.ok(
          navigationFor(
            model,
            SPECIES.find((s) => s.id === a.species),
          ).mask[cellAt(a.x, a.z)],
        );
      if (added.includes(cellAt(a.x, a.z))) visited = true;
    }
  }
  assert.ok(visited);
});
test("disconnected ponds do not lure fish across dry ground; day animals can settle at night", () => {
  const model = flat();
  paint(model, rectangle(8, 8, 9, 9), "water");
  run(model, 60);
  paint(model, rectangle(30, 30, 3, 3), "water");
  assert.ok(
    model.animals
      .filter((a) => a.species === "duck")
      .every((a) => !a.trail?.length),
  );
  model.environment = { night: true, camp: { x: 15, z: 18 } };
  run(model, 120);
  const daytime = model.animals.filter(
    (a) => !a.sheltered && rulesFor(a.species).active === "day",
  );
  assert.ok(daytime.some((a) => a.activity === "sleep" && !a.move));
  model.environment = { night: false };
  run(model, 12);
  assert.ok(model.animals.some((a) => a.move));
});
test("mountains cool the summit and create a rain shadow which follows wind direction", () => {
  const m = flat(),
    e = ensureEcology(m);
  e.settings.humidity = 0.85;
  for (let z = 5; z < 43; z++) m.heights[z * SIDE + 22] = 8;
  climateFields(m, { rain: 0.5 });
  const summit = sampleClimate(m, 22, 24),
    lee = sampleClimate(m, 24, 24),
    west = sampleClimate(m, 20, 24);
  assert.ok(summit.temperature < west.temperature - 20);
  assert.ok(summit.rain > lee.rain + 0.3);
  assert.ok(lee.shelter > 1);
  e.settings.wind = 2;
  climateFields(m, { rain: 0.5 });
  assert.ok(sampleClimate(m, 20, 24).shelter > 1);
  assert.equal(sampleClimate(m, 24, 24).shelter, 0);
});
test("cold terrain keeps snow; warm ground melts it and transfers meltwater to the soil", () => {
  const cold = flat(),
    warm = flat(),
    i = 20 * SIDE + 20;
  for (const m of [cold, warm]) {
    paint(m, [i], "snow");
    ensureEcology(m).settings.humidity = 0.1;
  }
  ensureEcology(cold).settings.temperature = -8;
  ensureEcology(warm).settings.temperature = 30;
  climateFields(cold);
  climateFields(warm);
  const moisture = warm.climate.moisture[i];
  for (let n = 0; n < 50; n++) {
    advanceEcology(cold, 1);
    advanceEcology(warm, 1);
  }
  assert.ok(ensureEcology(cold).snow[i] > 0.95);
  assert.ok(ensureEcology(warm).snow[i] < 0.05);
  assert.ok(warm.climate.moisture[i] > moisture);
});
test("volcanoes heat nearby slopes and water can extinguish a vent without deleting the island", () => {
  const m = flat(),
    vent = 20 * SIDE + 20;
  paint(m, brushCells(20, 20, 2), "volcano");
  const e = ensureEcology(m);
  assert.equal(
    e.vents.reduce((a, b) => a + b, 0),
    1,
  );
  const hot = sampleClimate(m, 20, 20),
    far = sampleClimate(m, 35, 35);
  assert.ok(hot.temperature > far.temperature + 30);
  paint(m, brushCells(20, 20, 2), "water");
  assert.equal(
    e.vents.reduce((a, b) => a + b, 0),
    0,
  );
  assert.ok(sampleClimate(m, 20, 20).temperature < hot.temperature - 20);
  assert.equal(m.cells[0], TILE.bare);
});
test("soil moisture and temperature control sapling growth and stages stay bounded", () => {
  const wet = flat(),
    dry = flat(),
    i = 15 * SIDE + 15;
  for (const m of [wet, dry]) paint(m, rectangle(14, 14, 5, 5), "forest");
  const w = ensureEcology(wet),
    d = ensureEcology(dry);
  w.settings.humidity = 0.95;
  d.settings.humidity = 0.1;
  d.settings.temperature = 37;
  for (let n = 0; n < 100; n++) {
    advanceEcology(wet, 1, { rain: 1 });
    advanceEcology(dry, 1, { rain: 0 });
  }
  assert.ok(w.age[i] > d.age[i] + 20);
  assert.ok(plantStage(w.age[i]) >= 1);
  assert.equal(plantStage(10000), 4);
  const ordinary = flat();
  paint(ordinary, [i], "forest");
  for (let n = 0; n < 60; n++) advanceEcology(ordinary, 1);
  assert.ok(
    plantStage(ordinary.ecology.age[i]) >= 1,
    "ordinary new saplings should grow without requiring an immediate rain spell",
  );
});
test("ecology state survives save/undo, validates data, and accepts pre-ecology saves", () => {
  const m = flat();
  paint(m, brushCells(15, 15, 2), "mountain");
  paint(m, [15 * SIDE + 15], "snow");
  const saved = snapshot(m),
    loaded = restore(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual([...loaded.ecology.snow], saved.ecology.snow);
  assert.deepEqual([...loaded.heights], saved.heights);
  loaded.ecology.snow[15 * SIDE + 15] = 0;
  assert.equal(saved.ecology.snow[15 * SIDE + 15], 1);
  const legacy = { ...saved };
  delete legacy.ecology;
  assert.ok(restore(legacy).climate);
  const invalid = JSON.parse(JSON.stringify(saved));
  invalid.ecology.settings.temperature = Infinity;
  assert.throws(() => restore(invalid));
  const before = snapshot(m);
  paint(m, brushCells(15, 15, 2), "lower");
  assert.deepEqual([...restore(before).heights], before.heights);
});
test("natural slopes are continuous across cell boundaries and share their elevation with animals", () => {
  const m = flat();
  assert.ok(Math.abs(surfaceHeight(m, 15.2, 16.4) - 0.8) < 1e-5);
  const flatGrid = elevationGrid(m);
  for (let n = 0; n < 6; n++) paint(m, brushCells(20, 20, 2), "mountain");
  assert.notEqual(elevationGrid(m), flatGrid);
  assert.ok(surfaceHeight(m, 20.5, 20.5) > 4);
  assert.ok(
    Math.abs(
      surfaceHeight(m, 20 - 1e-5, 20.2) - surfaceHeight(m, 20 + 1e-5, 20.2),
    ) < 0.001,
  );
  paint(m, brushCells(20, 20, 2), "water");
  assert.equal(surfaceHeight(m, 20.5, 20.5), 0.4);
});
test("sculpting a pond creates valid land and the volcano cap cannot be bypassed beside an existing vent", () => {
  const m = flat(),
    i = 20 * SIDE + 20;
  paint(m, [i], "water");
  assert.ok(paint(m, [i], "mountain"));
  assert.equal(m.cells[i], TILE.rock);
  assert.equal(m.heights[i], 1);
  const e = ensureEcology(m);
  for (let n = 0; n < 16; n++)
    e.vents[(7 + Math.floor(n / 4) * 4) * SIDE + 7 + (n % 4) * 4] = 1;
  const before = snapshot(m);
  assert.equal(
    paint(m, [7 * SIDE + 7, 7 * SIDE + 8, 7 * SIDE + 9], "volcano"),
    0,
  );
  assert.deepEqual(snapshot(m), before);
});
