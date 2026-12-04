import { natureHash } from "./ecology.mjs";
import { ensureCycle, recordWorld, DAY } from "./world-cycle.mjs";
const adjacent = (i, s) =>
  [
    i % s ? i - 1 : -1,
    i % s < s - 1 ? i + 1 : -1,
    i >= s ? i - s : -1,
    i < s * (s - 1) ? i + s : -1,
  ].filter((n) => n >= 0);
export const WARNING_SECONDS = 180;
export function landWarning(model, i) {
  const w = model.cycle,
    change = w?.landChange;
  if (!change || !change.cells.includes(i)) return null;
  return {
    kind: change.kind,
    progress: Math.min(
      1,
      Math.max(0, 1 - (change.at - w.elapsed) / WARNING_SECONDS),
    ),
    seconds: Math.max(0, Math.ceil(change.at - w.elapsed)),
  };
}
export function landChangeStep(model) {
  const w = ensureCycle(model),
    side = Math.sqrt(model.cells.length);
  w.nextLandChange ??= w.elapsed + DAY * 2;
  const event = w.landChange;
  if (event) {
    // Live observation time only: closing the game cannot consume the warning.
    if (w.elapsed < event.at) return false;
    let changed = 0;
    for (const i of event.cells) {
      if (
        event.kind === "sink" &&
        model.cells[i] !== 0 &&
        model.heights[i] <= 1
      ) {
        model.cells[i] = 0;
        model.heights[i] = 0;
        changed++;
      } else if (event.kind === "rise" && model.cells[i] === 0) {
        model.cells[i] = 1;
        model.heights[i] = 1;
        changed++;
      }
    }
    if (changed) {
      const e = model.ecology;
      for (const i of event.cells) {
        e.age[i] = 0;
        e.cover[i] = 0;
        e.succession[i] = 0;
        e.soil[i] = 0.9;
      }
      e.revision++;
      model.edits++;
      model.topologyDirty = true;
      recordWorld(
        model,
        event.kind === "sink"
          ? "那片渗水的低岸缓缓退入了海中。"
          : "浅滩露出了一小片新的沙洲。",
        "land",
      );
    }
    w.landChange = null;
    w.nextLandChange = w.elapsed + DAY * 2;
    return !!changed;
  }
  if (w.elapsed < w.nextLandChange) return false;
  const rise = (natureHash(Math.floor(w.elapsed / DAY), model.seed) & 1) === 0,
    candidates = [];
  for (let z = 5; z < side - 5; z++)
    for (let x = 5; x < side - 5; x++) {
      const i = z * side + x,
        near = adjacent(i, side);
      if (
        rise
          ? model.cells[i] === 0 &&
            near.some((n) => model.cells[n] !== 0 && model.heights[n] <= 2)
          : [1, 2, 5].includes(model.cells[i]) &&
            model.heights[i] === 1 &&
            near.some((n) => model.cells[n] === 0)
      )
        candidates.push(i);
    }
  if (!candidates.length) {
    w.nextLandChange = w.elapsed + DAY;
    return false;
  }
  const i =
    candidates[
      natureHash(Math.floor(w.elapsed), model.seed) % candidates.length
    ];
  w.landChange = {
    kind: rise ? "rise" : "sink",
    cells: [i],
    at: w.elapsed + WARNING_SECONDS,
  };
  model.ecology.revision++;
  recordWorld(
    model,
    rise
      ? "近岸出现砂砾与浅色潮纹，这里可能露出沙洲。"
      : "低岸出现渗水与细裂纹，动物开始避开这片地域。",
    "warning",
  );
  return false;
}
export function stabilizeLand(model) {
  const w = ensureCycle(model);
  if (!w.landChange) return false;
  w.landChange = null;
  w.nextLandChange = w.elapsed + DAY * 2;
  model.ecology.revision++;
  recordWorld(model, "你稳住了这片海岸，预警痕迹渐渐消退。", "power");
  return true;
}
