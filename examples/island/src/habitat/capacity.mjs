import { rulesFor } from "./animal-rules.mjs";
// All species share one regional budget; body size and trophic role cost space.
export function carryingCapacity(model, species) {
  const budgets = {},
    shares = {};
  for (const biome of ["grass", "forest", "water", "rock"]) {
    const cells = model.analysis.largest[biome],
      cost = { grass: 5, forest: 7, water: 3, rock: 8 }[biome];
    let quality = 0;
    for (const i of cells) {
      const wet = model.climate?.moisture[i] ?? 0.55,
        heat = model.climate?.heat[i] ?? 0,
        food = model.worldLife?.plants[i] ?? 0.7;
      quality += Math.max(
        0.15,
        Math.min(1, 0.55 + food * 0.35 + wet * 0.15 - heat),
      );
    }
    const budget = Math.max(0, Math.floor(quality / cost));
    budgets[biome] = {
      capacity: budget,
      count: model.animals.filter(
        (a) =>
          !a.sheltered &&
          species.find((s) => s.id === a.species)?.biome === biome,
      ).length,
      area: cells.length,
    };
    const eligible = species.filter(
      (s) =>
        s.biome === biome &&
        cells.length >= s.need &&
        Object.entries(s.extra ?? {}).every(
          ([b, n]) => model.analysis.largest[b].length >= n,
        ),
    );
    const weight = (s) =>
      (1 / Math.max(0.7, s.size) ** 1.15) *
      (s.id === "tiger"
        ? 0.14
        : s.id === "alligator"
          ? 0.19
          : s.id === "komodo"
            ? 0.25
            : rulesFor(s.id).social === 0
              ? 0.55
              : 1);
    const total = eligible.reduce((n, s) => n + weight(s), 0);
    const allot = eligible.map((s) => ({
      id: s.id,
      raw: (budget * weight(s)) / total,
      value: 0,
    }));
    let used = 0;
    for (const a of allot) {
      a.value = Math.floor(a.raw);
      used += a.value;
    }
    allot.sort(
      (a, b) => b.raw - b.value - (a.raw - a.value) || a.id.localeCompare(b.id),
    );
    for (let n = 0; n < budget - used && n < allot.length; n++)
      allot[n].value++;
    for (const a of allot) shares[a.id] = a.value;
  }
  return { budgets, shares };
}
export function mayArrive(model, spec) {
  const b = model.density?.budgets[spec.biome];
  return !b || b.count < b.capacity;
}
