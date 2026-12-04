// A small game climate, deliberately not a physical weather forecast.
// Heights are habitat levels; the lapse rate is tuned for a tiny island.
import { climateInfluence } from "./world-cycle.mjs";
import { successionStep } from "./regions.mjs";
export const GROWTH_STAGES = [0, 18, 50, 105, 190];
export const NATURE_TOOLS = ["mountain", "lower", "snow", "volcano"];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export function natureHash(i, seed = 21) {
  let h = Math.imul(i + 1, 1597334677) ^ Math.imul(seed, 3812015801);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  return (h ^ (h >>> 13)) >>> 0;
}
export function ensureEcology(model) {
  if (model.ecology) return model.ecology;
  const n = model.cells.length,
    age = new Float32Array(n),
    snow = new Float32Array(n),
    vents = new Uint8Array(n);
  for (let i = 0; i < n; i++)
    if (model.cells[i] === 3) age[i] = 95 + (natureHash(i, model.seed) % 110);
  return (model.ecology = {
    age,
    snow,
    vents,
    cover: new Uint8Array(n),
    degradation: new Float32Array(n),
    succession: Float32Array.from({ length: n }, (_, i) =>
      model.cells[i] === 3 ? 0.8 : model.cells[i] === 2 ? 0.15 : 0,
    ),
    soil: new Float32Array(n).fill(-1),
    settings: { temperature: 22, humidity: 0.52, wind: 0 },
    tick: 0,
    revision: 0,
  });
}
export function saveEcology(model) {
  const e = ensureEcology(model);
  return {
    age: [...e.age],
    snow: [...e.snow],
    vents: [...e.vents],
    cover: [...e.cover],
    degradation: [...e.degradation],
    succession: [...e.succession],
    moisture: [...e.soil].map((v) => Math.max(0, v)),
    settings: { ...e.settings },
  };
}
export function restoreEcology(model, data) {
  const e = ensureEcology(model),
    n = model.cells.length;
  if (!data) return;
  for (const [name, max] of [
    ["cover", 3],
    ["succession", 1],
    ["degradation", 1],
  ])
    if (data[name]) {
      if (
        !Array.isArray(data[name]) ||
        data[name].length !== n ||
        data[name].some(
          (v) =>
            !Number.isFinite(v) ||
            v < 0 ||
            v > max ||
            (name === "cover" && !Number.isInteger(v)),
        )
      )
        throw Error("地表存档不正确");
      e[name].set(data[name]);
    }
  for (const [name, max] of [
    ["age", 100000],
    ["snow", 1],
    ["vents", 1],
  ]) {
    const a = data[name];
    if (
      !Array.isArray(a) ||
      a.length !== n ||
      a.some(
        (v) =>
          !Number.isFinite(v) ||
          v < 0 ||
          v > max ||
          (name === "vents" && !Number.isInteger(v)),
      )
    )
      throw Error("生态存档不正确");
    e[name].set(a);
  }
  const s = data.settings;
  if (
    !s ||
    !Number.isFinite(s.temperature) ||
    s.temperature < -12 ||
    s.temperature > 38 ||
    !Number.isFinite(s.humidity) ||
    s.humidity < 0.1 ||
    s.humidity > 1 ||
    !Number.isInteger(s.wind) ||
    s.wind < 0 ||
    s.wind > 3
  )
    throw Error("气候存档不正确");
  e.settings = { ...s };
  if (e.vents.reduce((a, b) => a + b, 0) > 16) throw Error("热源数量不正确");
  if (data.moisture) {
    if (
      !Array.isArray(data.moisture) ||
      data.moisture.length !== n ||
      data.moisture.some((v) => !Number.isFinite(v) || v < 0 || v > 1)
    )
      throw Error("土壤存档不正确");
    e.soil.set(data.moisture);
  }
}
export function plantStage(age) {
  let n = 0;
  while (n < GROWTH_STAGES.length - 1 && age >= GROWTH_STAGES[n + 1]) n++;
  return n;
}
export function climateFields(model, weather = {}) {
  const e = ensureEcology(model),
    side = Math.sqrt(model.cells.length),
    n = model.cells.length;
  const old = model.climate,
    temperature = old?.temperature ?? new Float32Array(n),
    rain = old?.rain ?? new Float32Array(n),
    moisture = e.soil,
    heat = old?.heat ?? new Float32Array(n),
    shelter = old?.shelter ?? new Float32Array(n);
  const vents = [];
  for (let i = 0; i < n; i++) if (e.vents[i]) vents.push(i);
  const [wx, wz] = [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ][e.settings.wind],
    ambient = e.settings.temperature - (weather.night ? 3 : 0),
    humidity = e.settings.humidity;
  let snowy = 0,
    totalRain = 0,
    min = 100,
    max = -100;
  for (let i = 0; i < n; i++) {
    const x = i % side,
      z = Math.floor(i / side),
      h = model.heights[i];
    let peak = h,
      up = h,
      water = 0,
      localHeat = 0;
    for (let k = 1; k <= 8; k++) {
      const xx = x - wx * k,
        zz = z - wz * k;
      if (xx < 0 || zz < 0 || xx >= side || zz >= side) break;
      const hh = model.heights[zz * side + xx];
      peak = Math.max(peak, hh);
      if (k === 1) up = hh;
    }
    for (let dz = -2; dz <= 2; dz++)
      for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx,
          zz = z + dz;
        if (xx < 0 || zz < 0 || xx >= side || zz >= side) continue;
        const c = model.cells[zz * side + xx];
        if (c === 4 || c === 0) water += 1 / (1 + Math.abs(dx) + Math.abs(dz));
      }
    for (const v of vents) {
      const d = Math.hypot(x - (v % side), z - Math.floor(v / side));
      localHeat += Math.max(0, 1 - d / 7) ** 2 * 82;
    }
    const influence = climateInfluence(model, i);
    const shadow = Math.max(0, peak - h - 1),
      uplift = Math.max(0, h - up),
      wet = clamp(
        humidity * 0.55 +
          ((weather.rain ?? 0) + influence.rain) * 0.6 +
          water * 0.025,
        0,
        1,
      );
    const r = clamp(
      (wet - 0.35) * 1.25 + uplift * humidity * 0.2 - shadow * 0.105,
      0,
      1,
    );
    const t =
      ambient +
      influence.temp -
      Math.max(0, h - 1) * 3.3 +
      localHeat -
      e.snow[i] * 2;
    temperature[i] = t;
    heat[i] = clamp(localHeat / 82, 0, 1);
    rain[i] = r;
    shelter[i] = shadow;
    // Persistent soil moisture makes rain and melt matter after the sky clears.
    if (moisture[i] < 0)
      moisture[i] = clamp(0.55 + water * 0.035 + r * 0.25, 0, 1);
    totalRain += r;
    if (model.cells[i] !== 0) {
      min = Math.min(min, t);
      max = Math.max(max, t);
    }
    if (e.snow[i] > 0.15) snowy++;
  }
  model.climate = {
    temperature,
    rain,
    moisture,
    heat,
    shelter,
    min,
    max,
    meanRain: totalRain / n,
    snowy,
    side,
    revision: e.revision,
  };
  return model.climate;
}
export function advanceEcology(model, dt, weather = {}) {
  const e = ensureEcology(model);
  e.tick += dt;
  if (e.tick < 1) return false;
  const step = Math.min(2, e.tick);
  e.tick = 0;
  const c = climateFields(model, weather);
  let geometry = false;
  for (let i = 0; i < model.cells.length; i++) {
    if (model.cells[i] === 0) continue;
    const depleted = (model.worldLife?.plants[i] ?? 1) < 0.15,
      stress = c.moisture[i] < 0.4 || c.temperature[i] > 30;
    e.degradation[i] = clamp(
      e.degradation[i] +
        (depleted && stress ? 0.0015 : c.moisture[i] > 0.5 ? -0.0007 : 0) *
          step,
      0,
      1,
    );
    const t = c.temperature[i],
      oldSnow = e.snow[i],
      influence = climateInfluence(model, i);
    const accumulation = t < 1 ? c.rain[i] * 0.018 * step * (1 - t * 0.04) : 0;
    const melt = t > 0 ? Math.min(oldSnow, t * 0.0035 * step) : 0;
    e.snow[i] = clamp(oldSnow + accumulation - melt, 0, 1);
    c.moisture[i] = clamp(
      c.moisture[i] +
        c.rain[i] * 0.012 * step +
        melt * 0.5 +
        influence.water * step -
        (0.00035 + Math.max(t, 0) * 0.000025 + c.heat[i] * 0.012) * step,
      0.05,
      1,
    );
    if (model.cells[i] === 3) {
      const before = plantStage(e.age[i]),
        comfort = clamp(1 - Math.abs(t - 20) / 25, 0, 1),
        water = clamp((c.moisture[i] - 0.12) * 2, 0.05, 1.5);
      e.age[i] = Math.max(
        0,
        Math.min(
          2000,
          e.age[i] + step * (comfort * water - e.degradation[i] * 0.85),
        ),
      );
      if (plantStage(e.age[i]) !== before) {
        geometry = true;
        (model.growingCells ??= []).push(i);
      }
    }
  }
  successionStep(model, step);
  e.revision++;
  model.climate.revision = e.revision;
  return geometry;
}
export function sculpt(model, indices, tool) {
  if (!NATURE_TOOLS.includes(tool)) return 0;
  const e = ensureEcology(model),
    side = Math.sqrt(model.cells.length),
    valid = [...new Set(indices)].filter(
      (i) =>
        Number.isInteger(i) &&
        i >= 0 &&
        i < model.cells.length &&
        i % side >= 3 &&
        i % side < side - 3 &&
        Math.floor(i / side) >= 3 &&
        Math.floor(i / side) < side - 3 &&
        model.cells[i] !== 0,
    );
  if (!valid.length) return 0;
  const cx = valid.reduce((n, i) => n + (i % side), 0) / valid.length,
    cz = valid.reduce((n, i) => n + Math.floor(i / side), 0) / valid.length;
  let changed = 0;
  const centre = valid.reduce(
    (a, i) =>
      Math.hypot((i % side) - cx, Math.floor(i / side) - cz) <
      Math.hypot((a % side) - cx, Math.floor(a / side) - cz)
        ? i
        : a,
    valid[0],
  );
  if (
    tool === "volcano" &&
    e.vents.reduce((n, v) => n + v, 0) >= 16 &&
    !e.vents[centre]
  )
    return 0;
  for (const i of valid) {
    const d = Math.hypot((i % side) - cx, Math.floor(i / side) - cz);
    let h = model.heights[i];
    if (tool === "snow") {
      if (e.snow[i] < 0.98) {
        e.snow[i] = 1;
        changed++;
      }
      continue;
    }
    if (tool === "lower") {
      if (h > 1 || e.vents[i] || e.snow[i]) {
        model.heights[i] = Math.max(1, h - 2);
        e.vents[i] = 0;
        e.snow[i] = Math.max(0, e.snow[i] - 0.6);
        changed++;
      }
      continue;
    }
    const target =
      tool === "volcano"
        ? Math.max(2, 7 - Math.floor(d * 1.6))
        : Math.min(9, h + 1);
    if (model.cells[i] === 4) {
      model.cells[i] = 5;
      model.heights[i] = 1;
      h = 1;
      changed++;
    }
    if (target !== h) {
      model.heights[i] = target;
      changed++;
    }
    if (tool === "volcano") {
      model.cells[i] = 5;
      e.age[i] = 0;
      e.snow[i] = 0;
    }
  }
  if (tool === "volcano" && !e.vents[centre]) {
    e.vents[centre] = 1;
    changed++;
  }
  if (changed) {
    e.revision++;
    climateFields(model, model.environment);
  }
  return changed;
}
export function sampleClimate(model, x, z) {
  const c = model.climate ?? climateFields(model, model.environment),
    side = c.side,
    i =
      clamp(Math.floor(z), 0, side - 1) * side +
      clamp(Math.floor(x), 0, side - 1);
  return {
    temperature: c.temperature[i],
    rain: c.rain[i],
    moisture: c.moisture[i],
    snow: ensureEcology(model).snow[i],
    heat: c.heat[i],
    shelter: c.shelter[i],
  };
}
