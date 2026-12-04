import { key } from "@/core/grid";
import { MAT, type Terrain, type World } from "@/core/world";
import { emptyWorld } from "@/world/world";
import { resolveShape } from "@/resolve";
import { EMPTY_NAV } from "@/resolve/plan";
import { ensureEcology, natureHash } from "./ecology.mjs";
import { installNatureRegistry, plantProfile } from "./nature";
import { surfaceHeight } from "./topography.mjs";
import { SIDE, TOTAL, TILE } from "./model.mjs";
import { treeLayout } from "./plant-layout.mjs";

export function cityWorld(model: any) {
  installNatureRegistry();
  ensureEcology(model);
  const terrain: Terrain = {
    seed: model.seed,
    height: new Uint8Array(model.heights),
    material: new Uint8Array(TOTAL),
  };
  // Keep the coastal slab; natural slope geometry replaces the city's stacked
  // terraces above it. Ecology still reads the full editable elevation field.
  for (let i = 0; i < TOTAL; i++)
    if (terrain.height[i] > 1) terrain.height[i] = 1;
  const blocks = new Map(),
    floors = new Map();
  const treeCells = new Set(treeLayout(model).cells);
  for (let i = 0; i < TOTAL; i++) {
    const tile = model.cells[i],
      x = i % SIDE,
      z = Math.floor(i / SIDE);
    terrain.material[i] =
      tile === TILE.sea || tile === TILE.water
        ? MAT.water
        : tile === TILE.bare
          ? MAT.sand
          : tile === TILE.rock
            ? MAT.rock
            : MAT.grass;
    if (treeCells.has(i))
      blocks.set(key(x, 1, z), {
        kind: "tree",
        color: natureHash(i, model.seed) % 8,
        rot: 0,
        seq: i + 1,
      });
    if (tile === TILE.path) floors.set(key(x, 1, z), "path");
  }
  const world: World = {
    ...emptyWorld(model.seed),
    blocks,
    floors,
    nextSeq: TOTAL * 2 + 1,
  };
  const shape = resolveShape(world, terrain),
    plants = new Map();
  for (const s of shape.structures.values())
    if (s.kind === "tree") {
      const cell = s.cells[0],
        i = ((cell >> 6) & 63) * SIDE + (cell & 63),
        p = plantProfile(model, i);
      plants.set(s.id, p);
      s.hash =
        Math.imul(s.hash ^ p.stage ^ Math.round(p.ground * 256), 16777619) ^
        natureHash(p.seed, p.species.length);
    }
  for (const s of shape.structures.values())
    if (s.kind === "path") {
      for (const cell of s.cells) {
        const x = cell & 63,
          z = (cell >> 6) & 63;
        for (let dz = -2; dz <= 2; dz++)
          for (let dx = -2; dx <= 2; dx++) {
            const xx = x + dx,
              zz = z + dz;
            if (xx >= 0 && zz >= 0 && xx < SIDE && zz < SIDE)
              s.hash = Math.imul(
                s.hash ^ model.heights[zz * SIDE + xx],
                16777619,
              );
          }
      }
    }
  Object.assign(shape, {
    habitatNature: true,
    habitatPlants: plants,
    habitatModel: model,
  });
  // No urban dressing, street furniture or city actors enter the zoo.
  const dressing = {
    props: [],
    actors: [],
    sockets: [],
    nav: EMPTY_NAV,
    claims: new Map(),
    trace: [],
    hash: 42,
  };
  return { shape, dressing, terrain, world };
}
export function groundY(model: any, x: number, z: number) {
  return surfaceHeight(model, x, z);
}
