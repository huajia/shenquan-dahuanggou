import { compose, scaling, translation } from "@/core/mat4";
import { defineGenerator, defineLayer } from "@/gen/api";
import { allGenerators } from "@/gen/discover";
import { MeshBuilder, PATTERN } from "@/gen/mesh";
import { drawTree } from "@/gen/tree/tree.gen";
import { roundTree } from "@/gen/tree/species";
import { rngOf, tuft, lump, dab, TONE } from "@/parts/ground/kit";
import { overrideRegistries } from "@/render/registries";
import { natureHash, plantStage, ensureEcology } from "./ecology.mjs";
import { SIDE, TILE } from "./model.mjs";
import { surfaceHeight } from "./topography.mjs";
import {
  deformNaturalSurface,
  naturalSurfaceHash,
} from "./natural-surface.mjs";

export function plantProfile(model: any, i: number) {
  const x = i % SIDE,
    z = Math.floor(i / SIDE),
    e = ensureEcology(model),
    seed = natureHash(i, model.seed);
  const nearWater = [i - 1, i + 1, i - SIDE, i + SIDE].some(
    (n) =>
      n >= 0 &&
      n < model.cells.length &&
      (model.cells[n] === TILE.water || model.cells[n] === TILE.sea),
  );
  const species =
    model.heights[i] >= 4 || seed % 11 === 0
      ? "pine"
      : nearWater && seed % 3 === 0
        ? "willow"
        : seed % 7 === 0
          ? "fruit-tree"
          : seed % 5 === 0
            ? "grove-tree"
            : "round-tree";
  const px = x + 0.5,
    pz = z + 0.5;
  return {
    i,
    x,
    z,
    px,
    pz,
    seed,
    species,
    stage: plantStage(e.age[i]),
    ground: surfaceHeight(model, px, pz),
  };
}
const tree = defineGenerator({
  kind: "tree",
  build(s, plan) {
    const p = (plan as any).habitatPlants.get(s.id),
      out = new MeshBuilder({ ink: s.id });
    if (!p) return { mesh: out.build(), anchors: {} };
    if ((plan as any).habitatModel.plantSpritesReady) {
      // Root contact shade is blended into the ground shader, without an inked
      // polygon or a second occluding surface beneath the sprite.
      return { mesh: out.build(), anchors: {} };
    }
    const r = rngOf(p.seed),
      scale = [0.4, 0.8, 1.45, 2.3, 3.1][p.stage] * (0.78 + r("scale") * 0.43);
    out.at(compose(translation(p.px, p.ground, p.pz), scaling(scale)), () => {
      if (p.species === "round-tree")
        roundTree(out, r, { tall: 1.45, size: 1.08 });
      else drawTree(out, p.species, p.seed, false);
    });
    return { mesh: out.build(), anchors: {} };
  },
});
function chunkCells(chunk: any) {
  const cells = [];
  for (let z = chunk.z0; z <= chunk.z1; z++)
    for (let x = chunk.x0; x <= chunk.x1; x++) cells.push(z * SIDE + x);
  return cells;
}
const undergrowth = defineLayer({
  layer: "habitat-undergrowth",
  hash(chunk, plan) {
    const m = (plan as any).habitatModel,
      e = ensureEcology(m);
    let h = 2166136261;
    for (const i of chunkCells(chunk)) {
      h = Math.imul(
        h ^ m.cells[i] ^ (m.heights[i] << 4) ^ (e.vents[i] << 8),
        16777619,
      );
      for (const n of [i - 1, i + 1, i - SIDE, i + SIDE])
        h = Math.imul(h ^ (m.cells[n] ?? 0), 16777619);
    }
    return h >>> 0;
  },
  build(chunk, plan) {
    const model = (plan as any).habitatModel,
      e = ensureEcology(model),
      out = new MeshBuilder({ ink: "habitat-cover" });
    for (const i of chunkCells(chunk)) {
      const tile = model.cells[i],
        seed = natureHash(i, model.seed),
        r = rngOf(seed),
        x = (i % SIDE) + (seed % 2 ? 0.25 : 0.75),
        z = Math.floor(i / SIDE) + ((seed >>> 2) % 2 ? 0.25 : 0.75),
        y = surfaceHeight(model, x, z);
      if (tile === TILE.grass && seed % 3 === 0) {
        out.with(
          {
            color: seed % 2 ? "#8fb968" : "#bdd781",
            pattern: PATTERN.grass,
            ink: "grass",
            sway: 0.3,
          },
          () => tuft(out, x, y + 0.015, z, 0.15 + r("h") * 0.18, r, 4),
        );
        if (seed % 5 === 0)
          for (let f = 0; f < 3; f++)
            out.with(
              {
                color: ["#f8df97", "#e9b6a5", "#f6f0ca"][seed % 3],
                pattern: PATTERN.none,
                ink: "petals",
              },
              () =>
                dab(
                  out,
                  x + (r("fx", f) - 0.5) * 0.35,
                  y + 0.13,
                  z + (r("fz", f) - 0.5) * 0.35,
                  0.045,
                  TONE.up,
                  5,
                  0.04,
                ),
            );
      }
      if (tile === TILE.forest && seed % 4 === 0) {
        out.with(
          { color: "#86a85c", pattern: PATTERN.leaves, ink: "fern", sway: 0.3 },
          () => tuft(out, x, y, z, 0.2, r, 5),
        );
        if (seed % 3 === 0)
          out.with(
            {
              color: "#a2bf72",
              pattern: PATTERN.leaves,
              ink: "shrub",
              sway: 0.15,
            },
            () =>
              lump(out, x + 0.15, y + 0.16, z - 0.18, 0.22, 0.19, 0.2, {
                seg: 6,
                rings: 3,
                normal: TONE.lit,
              }),
          );
      }
      if (tile === TILE.rock && seed % 5 === 0 && !e.vents[i]) {
        out.with(
          {
            color: seed % 2 ? "#bab9a4" : "#c6b79a",
            pattern: PATTERN.rock,
            ink: "boulder",
          },
          () =>
            lump(out, x, y + 0.17, z, 0.27, 0.18 + r("h") * 0.22, 0.23, {
              seg: 6,
              rings: 3,
            }),
        );
        out.with({ color: "#9eae72", pattern: PATTERN.none, ink: "moss" }, () =>
          dab(out, x, y + 0.38, z, 0.1, TONE.up, 6, 0.025),
        );
      }
      if (tile === TILE.water) {
        const edge = [i - 1, i + 1, i - SIDE, i + SIDE].some(
          (n) => model.cells[n] && model.cells[n] !== TILE.water,
        );
        if (edge && seed % 3 === 0) {
          out.with(
            {
              color: "#8eaa63",
              pattern: PATTERN.leaves,
              ink: "reeds",
              sway: 0.7,
            },
            () => tuft(out, x, y + 0.02, z, 0.32 + r("h") * 0.2, r, 4),
          );
          out.with(
            { color: "#9d8050", pattern: PATTERN.none, ink: "reed-head" },
            () =>
              lump(out, x, y + 0.44, z, 0.025, 0.07, 0.025, {
                seg: 4,
                rings: 2,
              }),
          );
        } else if (seed % 9 === 0) {
          out.with(
            { color: "#8bb985", pattern: PATTERN.none, ink: "lily" },
            () => dab(out, x, y + 0.025, z, 0.16, TONE.up, 8, 0.012),
          );
          if (seed % 2)
            out.with(
              { color: "#f4d0b6", pattern: PATTERN.none, ink: "lily-flower" },
              () =>
                lump(out, x, y + 0.07, z, 0.06, 0.04, 0.06, {
                  seg: 5,
                  rings: 2,
                  normal: TONE.lit,
                }),
            );
        }
      }
      if (e.vents[i]) {
        out.at(
          translation(
            (i % SIDE) + 0.5,
            surfaceHeight(model, (i % SIDE) + 0.5, Math.floor(i / SIDE) + 0.5) +
              0.02,
            Math.floor(i / SIDE) + 0.5,
          ),
          () => {
            out.setColor("#665e52").setPattern(PATTERN.rock).setInk("crater");
            out.lathe(
              [
                [0.72, 0],
                [0.61, 0.22],
                [0.43, 0.23],
                [0.37, 0.1],
              ],
              { segments: 12 },
            );
            out.setColor("#ee9b45").setPattern(PATTERN.glow).setInk("lava");
            out.lathe(
              [
                [0.36, 0.09],
                [0.36, 0.14],
                [0, 0.14],
              ],
              { segments: 12 },
            );
            out.setColor("#f7cb6c");
            out.lathe(
              [
                [0.14, 0.145],
                [0, 0.15],
              ],
              { segments: 8 },
            );
          },
        );
      }
    }
    return { mesh: out.build(), anchors: {} };
  },
});
let installed = false;
export function installNatureRegistry() {
  if (installed) return;
  installed = true;
  const base = allGenerators();
  // Preserve the upstream's continuous rounded material contours. Deform its
  // own terrain and paths, rather than putting square cell caps on top of them.
  const path = defineGenerator({
    kind: "path",
    build(s, p, parts) {
      const out = base.forKind("path").build(s, p, parts);
      return {
        ...out,
        mesh: deformNaturalSurface((p as any).habitatModel, out.mesh),
      };
    },
  });
  const layers = base.layers().map((layer) =>
    layer.layer === "terrain"
      ? defineLayer({
          layer: layer.layer,
          hash: (chunk, p) =>
            naturalSurfaceHash(
              chunk,
              (p as any).habitatModel,
              layer.hash(chunk, p),
            ),
          build(chunk, p, parts) {
            const out = layer.build(chunk, p, parts);
            return {
              ...out,
              mesh: deformNaturalSurface((p as any).habitatModel, out.mesh),
            };
          },
        })
      : layer,
  );
  const registry = {
    ...base,
    forKind: (kind: any) =>
      kind === "tree" ? tree : kind === "path" ? path : base.forKind(kind),
    build: (s: any, p: any, parts: any) =>
      s.kind === "tree"
        ? tree.build(s, p, parts)
        : s.kind === "path"
          ? path.build(s, p, parts)
          : base.build(s, p, parts),
    layers: () => [...layers, undergrowth],
  };
  overrideRegistries({
    name: "zoo-natural-habitats",
    match: (p) => (p as any).habitatNature === true,
    generators: registry,
  });
}
