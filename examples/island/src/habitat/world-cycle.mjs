import {
  ensureEcology,
  advanceEcology,
  climateFields,
  natureHash,
  plantStage,
} from "./ecology.mjs";
import {
  advanceResources,
  ensureAnimalNeeds,
  worldLifeReport,
} from "./animal-world.mjs";
import { regionSummary } from "./regions.mjs";
export const DAY = 480,
  YEAR = DAY * 12,
  OFFLINE_CAP = 8 * 3600;
export const POWERS = {
  rain: {
    name: "甘霖庇佑",
    detail: "补充土壤水分，滋养植被",
    duration: 80,
    temp: -2,
    rain: 0.8,
    water: 0.012,
  },
  abundance: {
    name: "生长庇佑",
    detail: "恢复食源，扶持幼树",
    duration: 90,
    temp: 0,
    rain: 0.15,
    water: 0.003,
  },
  warmth: {
    name: "暖阳庇佑",
    detail: "局地回暖，帮助融雪",
    duration: 70,
    temp: 9,
    rain: 0,
    water: 0,
  },
  drought: {
    name: "干旱",
    detail: "水分减少，植被与居民寻找生机",
    duration: 75,
    temp: 7,
    rain: -0.7,
    water: -0.016,
  },
  cold: {
    name: "寒潮",
    detail: "降温积雪，居民寻找避寒处",
    duration: 75,
    temp: -18,
    rain: 0.5,
    water: 0,
  },
  storm: {
    name: "风暴",
    detail: "强降雨与降温，林荫成为庇护",
    duration: 65,
    temp: -6,
    rain: 1,
    water: 0.018,
  },
};
const prefixes = [
  "苇湾",
  "青岚",
  "松影",
  "月溪",
  "晴坡",
  "星苔",
  "栖云",
  "暖谷",
  "溪石",
  "花汀",
  "听雨",
  "晨露",
];
const suffixes = ["旅团", "家族", "小队", "族群"];
const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, n));
export function ensureCycle(model) {
  return (model.cycle ??= {
    version: 1,
    elapsed: model.time ?? 0,
    tick: 0,
    clans: {},
    effects: [],
    cooldowns: {},
    history: [],
    observed: [],
    goals: [],
    healthy: 0,
    interventions: 0,
    hunts: 0,
    retired: 0,
    recovery: {},
  });
}
export function recordWorld(model, text, kind = "nature") {
  const w = ensureCycle(model);
  w.history.unshift({
    day: 1 + Math.floor(w.elapsed / DAY),
    text: String(text).slice(0, 100),
    kind,
  });
  w.history.length = Math.min(40, w.history.length);
}
export function seasonAt(model) {
  const w = ensureCycle(model),
    phase = (w.elapsed % YEAR) / YEAR,
    index = Math.floor(phase * 4);
  return {
    index,
    name: ["春生", "盛夏", "秋熟", "冬藏"][index],
    offset: Math.sin(phase * Math.PI * 2) * 5,
    phase,
  };
}
export function climateInfluence(model, i) {
  const w = model.cycle;
  if (!w) return { temp: 0, rain: 0, water: 0, grow: 0, storm: 0 };
  const side = Math.sqrt(model.cells.length),
    x = (i % side) + 0.5,
    z = Math.floor(i / side) + 0.5;
  let temp = seasonAt(model).offset,
    rain = 0,
    water = 0,
    grow = 0,
    storm = 0;
  for (const f of w.effects) {
    const p = POWERS[f.kind];
    if (!p || f.until <= w.elapsed) continue;
    const strength = Math.max(0, 1 - Math.hypot(x - f.x, z - f.z) / f.radius);
    temp += p.temp * strength;
    rain += p.rain * strength;
    water += p.water * strength;
    if (f.kind === "abundance") grow += strength;
    if (f.kind === "storm") storm = Math.max(storm, strength);
  }
  return { temp, rain, water, grow, storm };
}
export function castPower(model, kind, x, z) {
  const w = ensureCycle(model),
    side = Math.sqrt(model.cells.length),
    p = POWERS[kind];
  if (
    !p ||
    !Number.isFinite(x) ||
    !Number.isFinite(z) ||
    x < 0 ||
    z < 0 ||
    x >= side ||
    z >= side ||
    model.cells[Math.floor(z) * side + Math.floor(x)] === 0
  )
    return { ok: false, message: "请在岛内选择一片地域" };
  if ((w.cooldowns[kind] ?? 0) > w.elapsed)
    return {
      ok: false,
      message: `${p.name}还需休息 ${Math.ceil(w.cooldowns[kind] - w.elapsed)} 秒`,
    };
  if (w.effects.length >= 4)
    return { ok: false, message: "已有四片地域正在变化，稍等它们平静下来" };
  w.effects.push({
    kind,
    x: Math.floor(x) + 0.5,
    z: Math.floor(z) + 0.5,
    radius: 6,
    until: w.elapsed + p.duration,
  });
  w.cooldowns[kind] = w.elapsed + p.duration + 25;
  w.interventions++;
  recordWorld(model, `${p.name}落在了小岛上。`, "power");
  model.ecology.revision++;
  climateFields(model, model.environment);
  return { ok: true, message: `${p.name} · 观察这一带的变化` };
}
export function clansFor(model) {
  const w = ensureCycle(model),
    groups = new Map();
  for (const a of model.animals) {
    if (a.sheltered) continue;
    if (!groups.has(a.species)) groups.set(a.species, []);
    groups.get(a.species).push(a);
  }
  const result = [];
  for (const [species, members] of groups) {
    if (members.length < 6 && !w.clans[species]) continue;
    if (!w.clans[species]) {
      const h = natureHash(members[0].id, model.seed);
      w.clans[species] = {
        name:
          prefixes[h % prefixes.length] + suffixes[(h >>> 5) % suffixes.length],
        custom: false,
      };
      recordWorld(
        model,
        `${w.clans[species].name}形成了，有了自己的同伴。`,
        "clan",
      );
    }
    result.push({
      species,
      ...w.clans[species],
      count: members.length,
      x: members.reduce((n, a) => n + a.x, 0) / members.length,
      z: members.reduce((n, a) => n + a.z, 0) / members.length,
      first: members[0].id,
    });
  }
  return result;
}
export function renameClan(model, species, value) {
  const w = ensureCycle(model),
    name = String(value).trim();
  if (
    !w.clans[species] ||
    [...name].length < 1 ||
    [...name].length > 12 ||
    /[<>\x00-\x1f]/u.test(name)
  )
    return false;
  w.clans[species] = { name, custom: true };
  recordWorld(model, `你为这个族群取名「${name}」。`, "clan");
  return true;
}
export function goalsFor(model) {
  const w = ensureCycle(model),
    e = ensureEcology(model),
    r = regionSummary(model),
    mature = [...e.age].filter(
      (v, i) => model.cells[i] === 3 && plantStage(v) >= 4,
    ).length;
  const goals = [
    {
      id: "neighbors",
      name: "四方来客",
      detail: "迎来 12 种动物",
      value: model.discovered.length,
      total: 12,
    },
    {
      id: "grove",
      name: "一片长大的林",
      detail: "让 30 格林木长到成熟",
      value: mature,
      total: 30,
    },
    {
      id: "regions",
      name: "会呼吸的地域",
      detail: "保有 6 种各不少于 12 格的自然地域",
      value: r.filter((v) => v.count >= 12 && v.id !== 11).length,
      total: 6,
    },
    {
      id: "care",
      name: "安居的小岛",
      detail: "连续照顾居民 3 分钟，使八成居民需求良好",
      value: Math.floor(w.healthy),
      total: 180,
    },
    {
      id: "watch",
      name: "自然观察家",
      detail: "观察 8 种不同习性",
      value: w.observed.length,
      total: 8,
    },
  ];
  for (const g of goals) {
    if (g.value >= g.total && !w.goals.includes(g.id)) {
      w.goals.push(g.id);
      recordWorld(model, `长期手记完成：${g.name}。`, "goal");
    }
    g.done = w.goals.includes(g.id);
    g.value = Math.min(g.total, g.value);
  }
  return goals;
}
export function advanceCycle(model, dt) {
  const w = ensureCycle(model);
  w.elapsed += dt;
  w.tick += dt;
  w.effects = w.effects.filter((e) => e.until > w.elapsed);
  if (w.tick < 2) return;
  const step = w.tick;
  w.tick = 0;
  const active = model.animals.filter((a) => !a.sheltered),
    good = active.filter((a) => {
      const n = ensureAnimalNeeds(a, model.seed);
      return (
        n.food > 0.35 && n.water > 0.35 && n.energy > 0.3 && n.comfort > 0.5
      );
    }).length;
  w.healthy =
    active.length >= 12 && good / active.length >= 0.8 ? w.healthy + step : 0;
  for (const a of active) {
    const habit = a.activity === "habit" ? a.habit : null;
    if (habit && !w.observed.includes(habit)) {
      w.observed.push(habit);
      recordWorld(model, `观察到了「${habit}」的生活方式。`, "habit");
    }
  }
  clansFor(model);
  goalsFor(model);
}
// Offline time grows plants and resources analytically; no unseen battles/deaths.
// 1 real minute = 1 ecological second, capped at eight real hours (480 steps).
export function applyOffline(model, savedAt, now = Date.now()) {
  const w = ensureCycle(model);
  if (
    !Number.isFinite(savedAt) ||
    savedAt <= 0 ||
    !Number.isFinite(now) ||
    now <= savedAt
  )
    return null;
  const real = Math.min(OFFLINE_CAP, Math.max(0, (now - savedAt) / 1000));
  if (real < 60) return null;
  const seconds = Math.floor(real / 60),
    e = ensureEcology(model),
    before = [...e.age];
  for (let k = 0; k < seconds; k++) {
    w.elapsed++;
    w.effects = w.effects.filter((f) => f.until > w.elapsed);
    advanceEcology(model, 1, model.environment ?? {});
    advanceResources(model, 1);
  }
  // Keep movement and action timers coherent, without hunger draining in absence.
  model.time += seconds;
  for (const a of model.animals) {
    a.move = null;
    a.actionUntil = 0;
    a.wait = 0;
    const n = ensureAnimalNeeds(a, model.seed);
    n.energy = Math.min(1, n.energy + seconds * 0.0008);
  }
  let grown = 0;
  for (let i = 0; i < before.length; i++)
    if (plantStage(e.age[i]) > plantStage(before[i])) grown++;
  if (w.landChange) w.landChange.at += seconds;
  if (w.nextLandChange) w.nextLandChange += seconds;
  const report = { minutes: Math.floor(real / 60), seconds, grown };
  recordWorld(
    model,
    `离开 ${report.minutes} 分钟，${grown} 格林木迈入新阶段，食源与地表继续恢复。`,
    "offline",
  );
  goalsFor(model);
  model.offlineReport = report;
  return report;
}
export function saveCycle(model) {
  const w = ensureCycle(model);
  return JSON.parse(JSON.stringify(w));
}
export function restoreCycle(model, data) {
  if (!data) {
    ensureCycle(model);
    return;
  }
  if (
    data.version !== 1 ||
    !Number.isFinite(data.elapsed) ||
    data.elapsed < 0 ||
    !Array.isArray(data.effects) ||
    data.effects.length > 4 ||
    !Array.isArray(data.history) ||
    data.history.length > 40
  )
    throw Error("世界手记存档不正确");
  const w = ensureCycle(model);
  w.elapsed = data.elapsed;
  for (const f of data.effects)
    if (
      !POWERS[f.kind] ||
      ![f.x, f.z, f.radius, f.until].every(Number.isFinite) ||
      f.x < 0 ||
      f.z < 0 ||
      f.x >= Math.sqrt(model.cells.length) ||
      f.z >= Math.sqrt(model.cells.length) ||
      f.radius < 1 ||
      f.radius > 8 ||
      f.until > data.elapsed + 120
    )
      throw Error("自然干预存档不正确");
  if (data.landChange) {
    const c = data.landChange;
    if (
      !["rise", "sink"].includes(c.kind) ||
      !Array.isArray(c.cells) ||
      c.cells.length > 3 ||
      c.cells.some(
        (i) => !Number.isInteger(i) || i < 0 || i >= model.cells.length,
      ) ||
      !Number.isFinite(c.at) ||
      c.at < data.elapsed ||
      c.at > data.elapsed + 180
    )
      throw Error("岸线预警存档不正确");
    w.landChange = { kind: c.kind, cells: [...c.cells], at: c.at };
  }
  w.nextLandChange = Number.isFinite(data.nextLandChange)
    ? Math.max(w.elapsed + 1, data.nextLandChange)
    : w.elapsed + DAY * 2;
  w.effects = data.effects
    .filter((f) => f.until > w.elapsed)
    .map((f) => ({ ...f }));
  w.clans = {};
  for (const [id, c] of Object.entries(data.clans ?? {})) {
    if (
      !/^[a-z-]+$/.test(id) ||
      !c ||
      typeof c.name !== "string" ||
      [...c.name].length > 12 ||
      /[<>\x00-\x1f]/u.test(c.name)
    )
      throw Error("族群存档不正确");
    w.clans[id] = { name: c.name, custom: !!c.custom };
  }
  w.history = data.history
    .filter((h) => Number.isFinite(h.day) && typeof h.text === "string")
    .map((h) => ({
      day: h.day,
      text: h.text.slice(0, 100),
      kind: String(h.kind).slice(0, 16),
    }));
  for (const key of ["goals", "observed"])
    w[key] = Array.isArray(data[key])
      ? data[key].filter((v) => typeof v === "string").slice(0, 40)
      : [];
  for (const key of ["healthy", "interventions", "hunts", "retired"])
    w[key] = Number.isFinite(data[key]) && data[key] >= 0 ? data[key] : 0;
  for (const key of ["cooldowns", "recovery"]) {
    w[key] = {};
    for (const [id, v] of Object.entries(data[key] ?? {}))
      if (Number.isFinite(v) && v >= 0 && v <= w.elapsed + 600) w[key][id] = v;
  }
}
