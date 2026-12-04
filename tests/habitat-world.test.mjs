import test from "node:test";
import assert from "node:assert/strict";
import { PluginRegistry } from "../src/plugin-registry.mjs";
import { habitatWorldPlugin } from "../src/habitat-world.mjs";

test("water regions use shared edges, reserved cells stay empty, and the recipe can be replayed", () => {
  const registry = new PluginRegistry();
  const remove = registry.install(habitatWorldPlugin),
    world = registry.get("habitat-world");
  const map = world.indexHabitat([
    ["water", "grass", "water"],
    ["water", "water", "shore"],
    ["grass", "shore", "grass"],
  ]);
  assert.deepEqual([...map.regionSize], [3, 1, 1, 3, 3, 1, 1, 1, 1]);
  const rules = [
    { id: "fish", terrain: ["water"], minRegion: 2, count: 3 },
    { id: "duck", terrain: ["shore"], beside: ["water"], count: 3 },
  ];
  const result = world.placeResidents(map, rules, 93, [0]);
  assert.deepEqual(
    new Set(
      result.residents.filter((r) => r.species === "fish").map((r) => r.index),
    ),
    new Set([3, 4]),
  );
  assert.deepEqual(result.missing, [
    { species: "fish", count: 1 },
    { species: "duck", count: 1 },
  ]);
  assert.deepEqual(world.placeResidents(map, rules, 93, [0]), result);
  assert.throws(() => world.indexHabitat([["water"], []]));
  assert.throws(() => world.seedRandom(0.01));
  remove();
  assert.equal(registry.get("habitat-world"), undefined);
});
