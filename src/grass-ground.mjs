import { meadowSun } from "./environment-light.mjs";

// Bake stationary blade roots and shadow vertices once for each view/terrain.
// Wind then deforms the free ends without sliding a flat clump over a hill.
export function grassGroundGeometry(stage, patch, templates, terrain, aspect) {
  if (!terrain?.landing) return null;
  const roots = templates.map((b) => {
    const x = patch.x + ((b.root - 144) * patch.span) / 288;
    const z = patch.z + ((112 - b.y) * patch.span) / 350;
    const world = terrain.landing(x, z),
      p = stage.project(x, world.y, z);
    return {
      x: p.x,
      y: p.y,
      world,
      height: ((b.height * patch.span * aspect) / 112) * p.scale,
      width: ((b.width * patch.span) / 288) * p.scale,
      unit: (patch.span / 288) * p.scale,
      reach: (((b.height * 1.5 + 12) * patch.span) / 288) * p.scale,
    };
  });
  const base = terrain.landing(patch.x, patch.z),
    height = patch.span * aspect * 0.38;
  const tip = meadowSun.shadow({ ...base, y: base.y + height }, terrain, {
    maxDistance: height * 3 + 50,
  });
  let shadow = null;
  if (tip) {
    const cx = (base.x + tip.x) * 0.5,
      cz = (base.z + tip.z) * 0.5;
    const dx = (tip.x - base.x) * 0.5,
      dz = (tip.z - base.z) * 0.5,
      r = patch.span * 0.1;
    shadow = Array.from({ length: 12 }, (_, i) => {
      const a = (i * Math.PI) / 6,
        x = cx + Math.cos(a) * (dx + r),
        z = cz + Math.cos(a) * dz + Math.sin(a) * r * 0.35;
      const world = terrain.landing(x, z);
      return { ...stage.project(x, world.y + 0.6, z), world };
    });
  }
  const left = Math.min(
    ...roots.map((r) => r.x - r.reach),
    ...(shadow ?? []).map((p) => p.x),
  );
  const right = Math.max(
    ...roots.map((r) => r.x + r.reach),
    ...(shadow ?? []).map((p) => p.x),
  );
  const top = Math.min(
    ...roots.map((r) => r.y - r.height),
    ...(shadow ?? []).map((p) => p.y),
  );
  const bottom = Math.max(
    ...roots.map((r) => r.y + 1),
    ...(shadow ?? []).map((p) => p.y),
  );
  return {
    roots,
    shadow,
    bounds: {
      x: (left + right) / 2,
      y: bottom,
      w: right - left,
      h: bottom - top,
    },
  };
}
