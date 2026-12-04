// Independent geometry setup, avoiding the town's old 6-bit cell-key rules.
// Actual terrain and trees use the exact production geometry generators.
import { key, CELL_H, SIZE_X, SIZE_Z } from "@/core/grid";
import { createFacts } from "@/resolve/facts/api";
import { EMPTY_NAV } from "@/resolve/plan";
import { createGeneratorRegistry, createPartRegistry } from "@/gen/api";
import { emptyMesh } from "@/gen/mesh";
import tree from "@/gen/tree/tree.gen";
import { terrainLayer } from "@/gen/terrain/terrain.gen";
import { overrideRegistries } from "@/render/registries";
import { SIDE, TOTAL, TILE } from "./model.mjs";

export function bigCityWorld(model: any) {
  const structures = new Map(),
    blocks = new Map(),
    kinds = new Map(),
    structureAt = new Map(),
    roles = new Map();
  const terrain = {
    seed: model.seed,
    height: new Uint8Array(model.heights),
    material: new Uint8Array(TOTAL),
  };
  for (let i = 0; i < TOTAL; i++) {
    const x = i % SIDE,
      z = Math.floor(i / SIDE),
      tile = model.cells[i];
    terrain.material[i] =
      tile === TILE.water || tile === TILE.sea
        ? 0
        : tile === TILE.rock
          ? 3
          : tile === TILE.bare
            ? 1
            : 2;
    if (tile === TILE.forest && (x + z) % 3 === 0) {
      const cell = key(x, model.heights[i], z),
        id = i + 1;
      blocks.set(cell, { kind: "tree", color: 1, rot: 0, seq: id });
      kinds.set(cell, "tree");
      structureAt.set(cell, id);
      roles.set(id, { role: "round-tree", rule: "benchmark" });
      structures.set(id, {
        id,
        kind: "tree",
        color: 1,
        seed: (i * 71 + 21) >>> 0,
        cells: [cell],
        edges: [],
        hash: (i * 331 + 17) >>> 0,
      });
    }
  }
  const world = {
    version: 1,
    seed: model.seed,
    nextSeq: TOTAL + 1,
    blocks,
    floors: new Map(),
    edges: new Map(),
  };
  const base = {
    world,
    terrain,
    kinds,
    structures,
    structureAt,
    floorAt: new Map(),
    edgeAt: new Map(),
    supports: [],
  };
  const facts = createFacts(base as any);
  const shape = {
    ...base,
    facts,
    roles,
    tags: new Map(),
    features: [],
    featuresByStructure: new Map(),
    sockets: [],
    socketsByOwner: new Map(),
    claims: new Map(),
    trace: [],
    hash: 42,
  };
  facts.attachShape(shape as any);
  const dressing = {
    props: [],
    actors: [],
    sockets: [],
    nav: EMPTY_NAV,
    claims: new Map(),
    trace: [],
    hash: 42,
  };
  overrideRegistries({
    name: "large-map-capacity",
    match: () => true,
    generators: createGeneratorRegistry([tree], [terrainLayer], () => ({
      mesh: emptyMesh(),
      anchors: {},
    })),
    parts: createPartRegistry([], () => ({ mesh: emptyMesh() })),
  });
  return { shape, dressing, world, terrain };
}
// The shared fixture selects this setup before starting its frame loop.
(window as any).habitatBenchmarkWorld = bigCityWorld;
await import("./bench");
