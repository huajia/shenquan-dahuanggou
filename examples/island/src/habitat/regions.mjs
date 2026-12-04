import { natureHash } from "./ecology.mjs";
export const COVER_TOOLS = ["shrub", "moss", "gravel"];
export const REGION_NAMES = [
  "海域",
  "草甸",
  "灌丛",
  "林下落叶",
  "湿润苔地",
  "旱草地",
  "砂砾坡",
  "浅滩",
  "高山草甸",
  "雪地",
  "火山荒地",
  "步道",
];
// Surface cover is independent of height and habitat connectivity.
export function regionAt(model, i) {
  const tile = model.cells[i],
    e = model.ecology,
    c = model.climate,
    wet = c?.moisture[i] ?? 0.5,
    t = c?.temperature[i] ?? 22,
    cover = e?.cover?.[i] ?? 0;
  if (tile === 0) return 0;
  if (tile === 6) return 11;
  if ((c?.heat[i] ?? 0) > 0.35) return 10;
  if ((e?.snow[i] ?? 0) > 0.35) return 9;
  if (tile === 4) return 7;
  if ((e?.degradation?.[i] ?? 0) > 0.72) return 6;
  if (cover === 3) return 6;
  if (cover === 2 && wet > 0.32) return 4;
  if (cover === 1 && tile !== 5) return 2;
  if (tile === 3) return wet > 0.78 ? 4 : 3;
  if (tile === 5) return model.heights[i] >= 4 && t < 12 ? 8 : 6;
  if (wet < 0.32) return 5;
  if (wet > 0.8 && t < 27) return 4;
  if (tile === 2 && (e?.succession?.[i] ?? 0) > 0.6) return 2;
  return tile === 1 ? 6 : 1;
}
export function regionSummary(model) {
  const counts = Array(REGION_NAMES.length).fill(0);
  for (let i = 0; i < model.cells.length; i++) counts[regionAt(model, i)]++;
  return counts
    .map((count, id) => ({ id, name: REGION_NAMES[id], count }))
    .filter((r) => r.count && r.id !== 0);
}
export function coverFood(model, i) {
  const r = regionAt(model, i);
  return r === 2 ? 1.18 : r === 4 ? 1.08 : r === 5 ? 0.65 : r === 6 ? 0.45 : 1;
}
export function naturalCover(model, i) {
  const r = regionAt(model, i);
  return r === 2 ? 0.65 : r === 4 ? 0.3 : r === 3 ? 1 : 0;
}
export function paintCover(model, indices, tool) {
  const kind = COVER_TOOLS.indexOf(tool) + 1;
  if (!kind) return 0;
  let count = 0;
  const e = model.ecology,
    side = Math.sqrt(model.cells.length);
  for (const i of new Set(indices)) {
    if (
      !Number.isInteger(i) ||
      i < 0 ||
      i >= model.cells.length ||
      i % side < 3 ||
      i % side >= side - 3 ||
      Math.floor(i / side) < 3 ||
      Math.floor(i / side) >= side - 3 ||
      [0, 4, 6].includes(model.cells[i]) ||
      e.cover[i] === kind
    )
      continue;
    e.cover[i] = kind;
    e.succession[i] = kind === 1 ? 0.85 : 0.15;
    count++;
  }
  if (count) {
    model.edits++;
    e.revision++;
  }
  return count;
}
export function successionStep(model, step) {
  const e = model.ecology,
    c = model.climate;
  if (!c) return;
  for (let i = 0; i < model.cells.length; i++) {
    if (![2, 3].includes(model.cells[i])) continue;
    const wet = c.moisture[i],
      t = c.temperature[i],
      stress = t < -6 || t > 35 || wet < 0.18 || (c.heat[i] ?? 0) > 0.3;
    const gain = stress ? -0.0009 : wet > 0.4 && t > 3 && t < 31 ? 0.00024 : 0;
    e.succession[i] = Math.max(
      0,
      Math.min(
        1,
        e.succession[i] +
          gain * step * (0.7 + (natureHash(i, model.seed) % 50) / 100),
      ),
    );
  }
}
