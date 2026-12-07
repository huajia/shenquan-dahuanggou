import { IslandMusic } from "./music.mjs";
import releaseInfo from "virtual:release-info";
import { bindIslandUpdates } from "./version-updates.mjs";
import { FrameHost } from "../../../../src/frame-host.mjs";
import { bindInteractionSurface } from "../../../../src/interaction-surface.mjs";
import { installWorldUI } from "./world-ui";
import {
  applyOffline,
  POWERS,
  castPower,
  ensureCycle,
} from "./world-cycle.mjs";
import { stabilizeLand } from "./land-change.mjs";
import { COVER_TOOLS } from "./regions.mjs";
import { analyse } from "./model.mjs";
import { createTownView } from "@/render";
import { generateTerrain } from "@/terrain/terrain";
import { createSignals } from "@/life/signals";
import {
  createModel,
  advance,
  paint,
  brushCells,
  snapshot,
  restore,
  SIDE,
  TILE,
  SPECIES,
  BY_ID,
  BIOMES,
  BIOME_NAMES,
} from "./model.mjs";
import { cityWorld, groundY } from "./city-world";
import { ZooAnimals } from "./animals";
import { GardenFeedback } from "./feedback";
import { installIcons, icon } from "./icons";
import { postcard } from "./photo";
import { setStyle } from "@/core/style";
import { Campfire } from "./campfire";
import { ClimateView } from "./climate-view";
import {
  ensureEcology,
  climateFields,
  sampleClimate,
  NATURE_TOOLS,
} from "./ecology.mjs";
import { createNatureExample } from "./nature-example.mjs";
import { loadHabitatMaterials } from "./materials";
import { ClimatePlants } from "./plants";
import { animalStatus } from "./animal-behavior.mjs";
import { worldLifeReport } from "./animal-world.mjs";
import { DIET_NAMES } from "./animal-rules.mjs";

const $ = (id: string) => document.getElementById(id)!;
const canvas = $("island") as HTMLCanvasElement;
const controlsIntro = $("controls-intro") as HTMLDialogElement;
controlsIntro.addEventListener("cancel", (event) => event.preventDefault());
$("controls-start").onclick = () => {
  controlsIntro.close();
  lastStamp = 0;
  canvas.focus({ preventScroll: true });
  frameHost.invalidate();
  updates.refresh();
  updates.safePoint();
};
const music = new IslandMusic({
  changed: (state) => {
    const status = document.getElementById("audio-status");
    if (status)
      status.textContent =
        {
          playing: "背景音乐播放中",
          muted: "声音已关闭",
          paused: "音乐已暂停",
          idle: "操作后开启音乐",
          unavailable: "音乐暂不可用",
          disposed: "音乐已停止",
        }[state] ?? "";
  },
});
const musicSuspended = () => music.setSuspended(document.hidden || paused);
for (const name of ["pointerdown", "keydown"])
  window.addEventListener(
    name,
    (event) => {
      if (event.isTrusted) void music.activate();
    },
    { capture: true, passive: true },
  );
window.addEventListener("pagehide", () => music.setSuspended(true));
window.addEventListener("pageshow", () => musicSuspended());
bindInteractionSurface($("garden"), { pauseOnRightClick: false });
const frameHost = new FrameHost({
  draw: frame,
  policy: () => ({
    fps: 30,
    animated: !paused && !controlsIntro.open,
    covered: document.hidden || controlsIntro.open,
    idleMs: 120,
  }),
  onError: (_phase, error) => console.error(error),
});
for (const name of [
  "pointerdown",
  "pointermove",
  "pointerup",
  "click",
  "wheel",
  "keydown",
  "input",
  "resize",
])
  window.addEventListener(name, () => frameHost.invalidate(), {
    capture: true,
    passive: true,
  });
document.addEventListener("visibilitychange", () => {
  musicSuspended();
  lastStamp = 0;
  frameHost.invalidate();
});
const brushCanvas = $("brush-preview") as HTMLCanvasElement;
const brush = brushCanvas.getContext("2d")!;
const exampleMode =
  new URLSearchParams(location.search).get("example") === "nature";
const KEY = exampleMode
  ? "open-source-island-nature-example-v2"
  : "open-source-island-island-v1";
const TOOL_NAMES = {
  view: "自在游览",
  grass: "铺一片草地",
  forest: "种一片林地",
  water: "挖一口水塘",
  rock: "叠一片岩地",
  path: "铺一条步道",
  bare: "还原成空地",
};
const TOOL_HELP = {
  view: "拖动游览 · 滚轮缩放 · 右键旋转",
  grass: "草地连成片，食草动物就会到来",
  forest: "相连的树木，留住喜欢林荫的动物",
  water: "把水塘挖宽一点，迎接水里的邻居",
  rock: "岩地连成片，山羊与陆龟会喜欢",
  path: "为这座小岛留一条散步的路",
  bare: "清出空地，给环境重新安排位置",
};
Object.assign(TOOL_NAMES, {
  mountain: "抬升一片山地",
  lower: "削低山地",
  snow: "铺上清凉积雪",
  volcano: "形成一座火山",
});
Object.assign(TOOL_HELP, {
  forest: "幼树随冷暖和水分慢慢长高",
  mountain: "反复涂画抬高山地，高处更冷，山后偏干",
  lower: "削低地形，也能移除火山热源",
  snow: "暖处会融化，高山与寒冷天气可以留住雪",
  volcano: "局地升温，融雪产生水分；一笔放置一座",
});
let model: any,
  view: any,
  animals: ZooAnimals,
  signals: any,
  tool = "view",
  radius = 1,
  paused = false,
  selected: number | null = null;
let history: any[] = [],
  future: any[] = [],
  filter = "all",
  lastSave = 0,
  saveDirty = false,
  saveTimer = 0,
  uiDirty = true,
  toastUntil = 0,
  environmentDirty = false;
let frameCount = 0,
  lastStamp = 0,
  fps = 0,
  fpsStart = performance.now(),
  fpsFrames = 0,
  ready = false;
let hover: { x: number; z: number } | null = null;
let portraitView = innerHeight > innerWidth;
const pointers = new Map<
  number,
  {
    x: number;
    y: number;
    startX: number;
    startY: number;
    type: string;
    button: number;
  }
>();
let gesture: any = null,
  stroke: any = null,
  lastPaint = 0;
let feedback: GardenFeedback,
  campfire: Campfire,
  pendingLand: number[] = [],
  hintUntil = 0,
  photoMode = false,
  captureQueued = false,
  photoUrl = "",
  timeMode = "day",
  weatherMode = "clear";
let climateView: ClimateView,
  lastEcologyUI = 0,
  lastGrowthBuild = 0,
  refreshClimateUI = () => {};
let plants: ClimatePlants;
let worldUI: any,
  hiddenAt = 0;
const updates = bindIslandUpdates({
  buildInfo: releaseInfo,
  canReload: () =>
    !stroke && pointers.size === 0 && !captureQueued && !controlsIntro.open,
  save: () => (ready ? save() : true),
  beforeReload: () => {
    paused = true;
    musicSuspended();
    frameHost.stop();
  },
  blocked: () => controlsIntro.open,
});
const paletteTools = {
  habitat: "grass",
  landform: "mountain",
  powers: "power-rain",
};
for (const [id, p] of Object.entries(POWERS)) {
  TOOL_NAMES["power-" + id] = p.name;
  TOOL_HELP["power-" + id] = p.detail + " · 点击一片地域";
}
Object.assign(TOOL_NAMES, {
  shrub: "营造灌丛",
  moss: "铺一片苔地",
  gravel: "铺一片砂砾",
});
Object.assign(TOOL_HELP, {
  shrub: "灌丛提供掩体与嫩叶，吸引藏身的邻居",
  moss: "潮湿时苔地更茂盛，干燥时逐渐消退",
  gravel: "给地表留些疏松砂砾与裸露细石",
});
function updateToolRail() {
  const rail = $("build-dock").querySelector<HTMLElement>(".tool-rail")!;
  const list = [
    $("habitat-tools"),
    $("landform-tools"),
    $("powers-tools"),
  ].find((e) => !e.hidden)!;
  rail.classList.toggle("more-left", list.scrollLeft > 3);
  rail.classList.toggle(
    "more-right",
    list.scrollWidth - list.clientWidth - list.scrollLeft > 3,
  );
}
installIcons();
function panelsClose() {
  worldUI?.close();
  for (const id of ["growth-panel", "scene-panel", "collection"])
    $(id).hidden = true;
  for (const id of ["growth-toggle", "scene-toggle", "collection-toggle"])
    $(id).setAttribute("aria-expanded", "false");
}
function togglePanel(id: string, trigger: string) {
  const open = $(id).hidden;
  panelsClose();
  $(id).hidden = !open;
  $(trigger).setAttribute("aria-expanded", String(open));
  if (id === "collection" && open) paintCollection();
}
function hint(x = innerWidth / 2, y = innerHeight - 210, following = false) {
  if (tool === "view" || photoMode) return;
  const e = $("gesture-hint");
  e.hidden = false;
  e.classList.toggle("following", following);
  e.style.left = `${Math.max(112, Math.min(innerWidth - 112, x))}px`;
  e.style.top = `${Math.max(105, Math.min(innerHeight - 130, y))}px`;
  hintUntil = performance.now() + (following ? 900 : 2600);
}
function focusAnimal(id: number) {
  const a = model.animals.find((a) => a.id === id);
  if (!a) return;
  chooseTool("view");
  $("animal-card").hidden = true;
  selected = null;
  view.setCamera({
    target: [a.x, 0.7, a.z],
    zoom: innerHeight > innerWidth ? 3.4 : 4.5,
  });
  scheduleSave();
}
function setPhoto(open: boolean) {
  finishStroke();
  panelsClose();
  $("animal-card").hidden = true;
  selected = null;
  chooseTool("view");
  photoMode = open;
  $("garden").dataset.mode = open ? "photo" : "view";
  $("photo-mode").hidden = !open;
  $("gesture-hint").hidden = true;
  if (!open) {
    captureQueued = false;
    $("photo-shutter").removeAttribute("disabled");
    $("photo-result").hidden = true;
  }
}
function capturePhoto() {
  captureQueued = false;
  const count = model.animals.filter((a) => !a.sheltered).length;
  try {
    const output = postcard(
      canvas,
      brushCanvas,
      1 + Math.floor(model.time / 480),
      model.discovered.length,
      count,
    );
    output.toBlob((blob) => {
      if (!blob) {
        notice("照片没有保存成功", "请再拍一次。");
        $("photo-shutter").removeAttribute("disabled");
        return;
      }
      if (photoUrl) URL.revokeObjectURL(photoUrl);
      photoUrl = URL.createObjectURL(blob);
      ($("photo-preview") as HTMLImageElement).src = photoUrl;
      const link = $("photo-download") as HTMLAnchorElement;
      link.href = photoUrl;
      link.download = `我的动物园-第${1 + Math.floor(model.time / 480)}天.png`;
      $("photo-result").hidden = false;
      $("photo-shutter").removeAttribute("disabled");
    }, "image/png");
    $("garden").classList.remove("shutter-flash");
    void $("garden").offsetWidth;
    $("garden").classList.add("shutter-flash");
  } catch {
    notice("照片暂时没有生成", "请再拍一次。");
    $("photo-shutter").removeAttribute("disabled");
  }
}
function notice(title: string, detail = "") {
  $("toast").replaceChildren();
  const strong = document.createElement("strong");
  strong.textContent = title;
  $("toast").append(strong);
  if (detail) {
    const span = document.createElement("span");
    span.textContent = detail;
    $("toast").append(span);
  }
  $("toast").hidden = false;
  toastUntil = performance.now() + 4200;
}
function save() {
  clearTimeout(saveTimer);
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        savedAt: Date.now(),
        model: snapshot(model),
        camera: view.getCamera(),
        portrait: innerHeight > innerWidth,
        ambience: {
          time: timeMode,
          weather: weatherMode,
          sound: feedback?.sound ?? true,
        },
      }),
    );
    $("save-state").textContent = "已自动保存";
    $("save-state").removeAttribute("data-failed");
    saveDirty = false;
    lastSave = model.time;
    return true;
  } catch {
    $("save-state").textContent = "本机存储不可用，本次仍可游玩";
    $("save-state").dataset.failed = "true";
    return false;
  }
}
function scheduleSave() {
  saveDirty = true;
  $("save-state").textContent = "正在保存…";
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(save, 650);
}
function rebuild(growth = false) {
  model.plantSpritesReady = !!plants?.mesh;
  feedback?.release();
  const next = cityWorld(model);
  view.setTown(
    next.shape,
    next.dressing,
    growth ? { spread: true } : undefined,
  );
  if (!growth) campfire?.rebuild(model);
  if (pendingLand.length) feedback?.trees(next.shape, pendingLand);
  else if (growth && model.growingCells?.length)
    feedback?.trees(next.shape, model.growingCells, true);
  model.growingCells = [];
  pendingLand = [];
  environmentDirty = false;
  model.ecologyGeometryDirty = false;
  uiDirty = true;
  lastGrowthBuild = performance.now();
  if (climateView) climateView.lastRevision = -1;
}
function chooseTool(next: string) {
  tool = next;
  if (next !== "view") panelsClose();
  $("garden").dataset.mode = photoMode
    ? "photo"
    : next === "view"
      ? "view"
      : "build";
  $("build-dock").hidden = next === "view";
  const category = next.startsWith("power-")
    ? "powers"
    : NATURE_TOOLS.includes(next) || COVER_TOOLS.includes(next)
      ? "landform"
      : "habitat";
  for (const id of ["habitat", "landform", "powers"])
    $(id + "-tools").hidden = id !== category;
  document
    .querySelectorAll<HTMLElement>("[data-palette]")
    .forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.palette === category)),
    );
  if (next !== "view") paletteTools[category] = next;
  document
    .querySelectorAll<HTMLButtonElement>("[data-tool]")
    .forEach((button) => {
      const active = button.dataset.tool === next;
      button.classList.toggle("selected", active);
      button.setAttribute("aria-pressed", String(active));
    });
  $("tool-name").textContent = TOOL_NAMES[next];
  $("tool-help").textContent = TOOL_HELP[next];
  canvas.classList.toggle("painting", next !== "view");
  hover = null;
  drawBrush();
  if (next !== "view") hint();
  else $("gesture-hint").hidden = true;
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>(".tool.selected")?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
    updateToolRail();
  });
}
function updateUI() {
  uiDirty = false;
  $("undo").toggleAttribute("disabled", history.length === 0);
  $("redo").toggleAttribute("disabled", future.length === 0);
  const active = model.animals.filter((a) => !a.sheltered);
  $("species-count").textContent = String(model.discovered.length);
  $("animal-count").textContent = String(active.length);
  $("biome-stats").innerHTML = BIOMES.map(
    (b) =>
      `<button class="biome-stat" data-biome="${b}" aria-label="编辑${BIOME_NAMES[b]}"><span><i class="biome-dot ${b}"></i>${BIOME_NAMES[b]}</span><b>${model.analysis.area[b]}</b></button>`,
  ).join("");
  $("biome-stats")
    .querySelectorAll<HTMLButtonElement>("[data-biome]")
    .forEach(
      (button) => (button.onclick = () => chooseTool(button.dataset.biome!)),
    );
  const unknown = model.habitats.filter(
    (h) => !model.discovered.includes(h.id),
  );
  unknown.sort(
    (a, b) =>
      Number(b.eligible) - Number(a.eligible) || b.progress - a.progress,
  );
  const next = unknown[0];
  if (next) {
    const spec = BY_ID[next.id];
    $("next-name").textContent = spec.name;
    $("next-progress").style.width = `${Math.round(next.progress * 100)}%`;
    const missing = Object.entries(spec.extra ?? {})
      .filter(([b, n]) => model.analysis.largest[b].length < (n as number))
      .map(([b, n]) => `${n} 格相连${BIOME_NAMES[b]}`);
    $("next-requirement").textContent = next.eligible
      ? "环境已经合适，等它慢慢走进来。"
      : `${next.area} / ${spec.need} 格相连${BIOME_NAMES[spec.biome]}${missing.length ? "，还需" + missing.join("、") : ""}`;
    $("suggest-tool").innerHTML = next.eligible
      ? "等待新邻居 <span>♡</span>"
      : `去扩一片${BIOME_NAMES[spec.biome]} <span>↗</span>`;
    $("suggest-tool").onclick = () => chooseTool(spec.biome);
  } else {
    $("next-name").textContent = "邻居都到齐了";
    $("next-requirement").textContent = "继续扩大生境，让每个种群都热闹起来。";
    $("next-progress").style.width = "100%";
    $("suggest-tool").textContent = "看看动物朋友";
    $("suggest-tool").onclick = () => openCollection(true);
  }
  const capacity = model.habitats.reduce((n, h) => n + h.capacity, 0);
  document.getElementById("collection-count")!.textContent =
    `${model.discovered.length} / ${SPECIES.length}`;
  if (!$("collection").hidden) paintCollection();
  if (selected !== null) showAnimal(selected, false);
  $("garden").dataset.residents = String(active.length);
  $("garden").dataset.species = String(model.discovered.length);
  $("garden").dataset.capacity = String(capacity);
  $("garden").dataset.habitats = JSON.stringify(model.analysis.area);
}
function openCollection(open: boolean) {
  if (open) panelsClose();
  $("collection").hidden = !open;
  $("collection-toggle").setAttribute("aria-expanded", String(open));
  if (open) {
    paintCollection();
    $("animal-card").hidden = true;
    selected = null;
  }
}
function paintCollection() {
  const list = $("species-list");
  list.replaceChildren();
  for (const spec of SPECIES) {
    if (filter !== "all" && spec.biome !== filter) continue;
    const status = model.habitats.find((h) => h.id === spec.id),
      known = model.discovered.includes(spec.id);
    const row = document.createElement("div");
    row.className = "species-entry" + (known ? "" : " locked");
    row.dataset.species = spec.id;
    const portrait = document.createElement("div");
    portrait.className = "species-portrait";
    if (known) {
      const atlas = animals.atlases.get(spec.id);
      if (atlas) {
        const image = document.createElement("canvas");
        image.width = 64;
        image.height = 64;
        const tile = 7;
        image
          .getContext("2d")!
          .drawImage(
            atlas.texture.image,
            (tile % 16) * atlas.tile,
            Math.floor(tile / 16) * atlas.tile,
            atlas.tile,
            atlas.tile,
            0,
            0,
            64,
            64,
          );
        portrait.append(image);
      } else portrait.textContent = "♧";
    } else portrait.textContent = "?";
    row.append(portrait);
    const info = document.createElement("div");
    info.className = "species-info";
    const strong = document.createElement("strong");
    strong.textContent = spec.name;
    info.append(strong);
    if (known) {
      const count = document.createElement("span");
      count.className = "resident-count";
      count.textContent = `${status.count} 位 · 可再迎接 ${Math.max(0, status.capacity - status.count)} 位`;
      info.append(count);
    }
    const p = document.createElement("p");
    p.textContent = known
      ? status.eligible
        ? "在喜欢的环境里安家。"
        : "环境有变，补回它喜欢的栖地。"
      : `${spec.need} 格相连${BIOME_NAMES[spec.biome]}${
          spec.extra
            ? " ＋ " +
              Object.entries(spec.extra)
                .map(([b, n]) => `${n} 格${BIOME_NAMES[b]}`)
                .join("、")
            : ""
        }`;
    info.append(p);
    row.append(info);
    const button = document.createElement("button"),
      visible = model.animals.some(
        (a) => a.species === spec.id && !a.sheltered,
      );
    button.textContent = known ? (visible ? "去看看" : "恢复生境") : "造个家";
    button.onclick = () => {
      if (known) {
        const actor = model.animals.find(
          (a) => a.species === spec.id && !a.sheltered,
        );
        if (actor) {
          view.setCamera({ target: [actor.x, 1, actor.z], zoom: 4.5 });
          chooseTool("view");
          showAnimal(actor.id);
          openCollection(false);
          scheduleSave();
        } else {
          chooseTool(spec.biome);
          openCollection(false);
          notice(
            "为老朋友恢复生境",
            `连起一片${BIOME_NAMES[spec.biome]}，照料中的居民就能回来。`,
          );
        }
      } else {
        chooseTool(spec.biome);
        openCollection(false);
      }
    };
    row.append(button);
    list.append(row);
  }
}
function showAnimal(id: number, reveal = true) {
  const actor = model.animals.find((a) => a.id === id);
  if (!actor) return;
  selected = id;
  const spec = BY_ID[actor.species],
    status = model.habitats.find((h) => h.id === spec.id);
  const life = animalStatus(model, actor),
    bars = [
      ["food", "饱食"],
      ["water", "水分"],
      ["energy", "精力"],
      ["comfort", "舒适"],
    ];
  const card = $("animal-card");
  card.innerHTML = `<button aria-label="关闭居民观察">×</button><span class="eyebrow">岛上的第 ${actor.id} 位居民</span><h2>${spec.name}</h2><strong class="animal-activity">${life.activity}</strong><p class="animal-advice">${life.advice}</p><div class="need-bars">${bars.map(([key, name]) => `<div><span>${name}</span><meter min="0" max="1" low=".3" optimum=".8" value="${life.needs[key]}" aria-label="${name}"></meter><small>${Math.round(life.needs[key] * 100)}%</small></div>`).join("")}</div><p class="animal-profile">${life.habit} · ${DIET_NAMES[life.rule.diet]} · ${life.rule.active === "night" ? "夜间更活跃" : life.rule.active === "flex" ? "按自己的节奏活动" : "白天更活跃"}<br>附近 ${life.temperature}°C · 喜欢 ${life.rule.low}～${life.rule.high}°C<br>同伴 ${status.count} 只 · 当前生境容量 ${status.capacity} 只</p><button class="focus-animal">近看这位朋友 ↗</button><span class="small-label">每个种群有六种配色</span><div class="swatches" aria-label="已到来的配色">${Array.from({ length: Math.min(6, status.count) }, () => "<i></i>").join("")}</div>`;
  card.querySelector("button")!.onclick = () => {
    card.hidden = true;
    selected = null;
  };
  if (reveal) card.hidden = false;
  (card.querySelector(".focus-animal") as HTMLButtonElement).onclick = () =>
    focusAnimal(actor.id);
}
function refreshLifeUI() {
  const r = worldLifeReport(model),
    root = $("garden");
  root.dataset.activities = JSON.stringify(
    model.animals.reduce((o, a) => {
      o[a.activity] = (o[a.activity] ?? 0) + 1;
      return o;
    }, {}),
  );
  root.dataset.animalNeeds = JSON.stringify(r);
  const title = $("life-title"),
    note = $("life-note");
  title.textContent =
    r.need === "good"
      ? "邻居们正过自己的小日子"
      : r.need === "water"
        ? `${r.water} 位邻居需要清水`
        : r.need === "food"
          ? `${r.food} 位邻居想找食物`
          : r.need === "comfort"
            ? `${r.comfort} 位邻居在找舒适处`
            : `${r.energy} 位邻居需要歇息`;
  note.textContent =
    r.need === "water"
      ? "把水塘放在连通陆地旁，给岸边留条路。"
      : r.need === "food"
        ? "连片草地、林下与水域会恢复食物；留些生长空间。"
        : r.need === "comfort"
          ? "林荫能挡雨纳凉，远离过热火口，冷处可留出温暖低地。"
          : r.need === "rest"
            ? "林间与舒适岸边适合休息，昼夜作息因物种而异。"
            : `正在进食 ${r.eating} 位 · 休息 ${r.resting} 位${r.care ? " · 照料中 " + r.care + " 位" : ""}`;
  if (selected !== null && !$("animal-card").hidden)
    showAnimal(selected, false);
}
function worldAt(px: number, py: number) {
  const ray = view.screenToRay(px, py);
  for (let y = 9; y >= 0.28; y -= 0.12) {
    const t = (y - ray.origin[1]) / ray.dir[1],
      x = ray.origin[0] + ray.dir[0] * t,
      z = ray.origin[2] + ray.dir[2] * t;
    if (x < 0 || z < 0 || x >= SIDE || z >= SIDE) continue;
    if (y <= groundY(model, x, z) + 0.06) return { x, z };
  }
  return null;
}
function drawBrush() {
  brush.clearRect(0, 0, brushCanvas.width, brushCanvas.height);
  if (!hover || tool === "view") return;
  brush.lineWidth = 1.4;
  brush.strokeStyle = tool === "water" ? "#4b91a9" : "#fffdf0";
  brush.fillStyle = tool === "water" ? "#94d7df42" : "#fff5c22a";
  for (const i of brushCells(hover.x, hover.z, radius)) {
    if (model.cells[i] === TILE.sea) continue;
    const x = i % SIDE,
      z = Math.floor(i / SIDE),
      y = groundY(model, x + 0.5, z + 0.5) + 0.035;
    const corners = [
      [x, y, z],
      [x + 1, y, z],
      [x + 1, y, z + 1],
      [x, y, z + 1],
    ].map((p) => view.worldToScreen(p));
    brush.beginPath();
    corners.forEach(([xx, yy], n) =>
      n ? brush.lineTo(xx, yy) : brush.moveTo(xx, yy),
    );
    brush.closePath();
    brush.fill();
    brush.stroke();
  }
}
function paintAt(point: any) {
  if (!point || !stroke) return;
  if (tool.startsWith("power-")) {
    if (stroke.changed) return;
    const result = castPower(model, tool.slice(6), point.x, point.z);
    notice(result.message);
    if (result.ok) {
      stroke.changed = true;
      uiDirty = true;
      scheduleSave();
    }
    return;
  }
  if (tool === "volcano" && stroke.changed) return;
  const previous = stroke.last ?? point,
    steps = Math.max(
      1,
      Math.ceil(Math.hypot(point.x - previous.x, point.z - previous.z) * 2),
    );
  const cells = [];
  for (let step = 0; step <= steps; step++) {
    const t = step / steps;
    cells.push(
      ...brushCells(
        previous.x + (point.x - previous.x) * t,
        previous.z + (point.z - previous.z) * t,
        radius,
      ),
    );
  }
  stroke.last = point;
  const unique = [...new Set<number>(cells)],
    natural = NATURE_TOOLS.includes(tool);
  if (natural) stroke.sculpted ??= new Set();
  const paintCells = natural
    ? unique.filter((i) => !stroke.sculpted.has(i))
    : unique;
  if (!paintCells.length) return;
  const changed = paintCells.filter(
    (i) =>
      model.cells[i] !== TILE.sea && (natural || model.cells[i] !== TILE[tool]),
  );
  if (paint(model, paintCells, tool)) {
    if (natural) for (const i of paintCells) stroke.sculpted.add(i);
    environmentDirty = true;
    stroke.changed = true;
    uiDirty = true;
    feedback.pop(model, changed, tool);
    if (tool === "forest") pendingLand.push(...changed);
    if (climateView.inspect) {
      climateView.probe = point;
      $("climate-probe").textContent = climateView.describe(model);
    }
  }
}
function finishStroke() {
  if (stroke?.changed) {
    history.push(stroke.before);
    if (history.length > 30) history.shift();
    future = [];
    scheduleSave();
    uiDirty = true;
  }
  stroke = null;
  if (environmentDirty) rebuild();
}
function historyMove(redo = false) {
  finishStroke();
  const from = redo ? future : history,
    to = redo ? history : future;
  if (!from.length) return;
  to.push(snapshot(model));
  model = restore(from.pop());
  rebuild();
  scheduleSave();
  uiDirty = true;
}
function resize() {
  view.resize(innerWidth, innerHeight);
  brushCanvas.width = innerWidth;
  brushCanvas.height = innerHeight;
  drawBrush();
  const portrait = innerHeight > innerWidth;
  if (ready && portrait !== portraitView) overview();
  portraitView = portrait;
}
function overview() {
  const portrait = innerWidth < innerHeight;
  view.setCamera({
    yaw: 25,
    pitch: portrait ? 56 : 48,
    zoom: portrait ? Math.min(0.7, (innerWidth / innerHeight) * 0.98) : 1.1,
    target: [24, 0, 24],
  });
  scheduleSave();
}
function pair() {
  const [a, b] = [...pointers.values()];
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    d: Math.hypot(a.x - b.x, a.y - b.y),
    angle: Math.atan2(b.y - a.y, b.x - a.x),
  };
}
function installInput() {
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  canvas.addEventListener("pointerdown", (event) => {
    panelsClose();
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      type: event.pointerType,
      button: event.button,
    });
    if (pointers.size === 2) {
      finishStroke();
      gesture = pair();
      return;
    }
    if (pointers.size > 2) return;
    gesture = {
      moved: false,
      pan: tool === "view" || event.shiftKey || event.button !== 0,
      rotate: event.button === 2,
    };
    if (!gesture.pan) {
      stroke = { before: snapshot(model), changed: false };
      const y = event.clientY - (event.pointerType === "touch" ? 76 : 0);
      hover = worldAt(event.clientX, y);
      hint(event.clientX, y - 23, true);
      if (event.pointerType !== "touch") paintAt(hover);
    }
  });
  canvas.addEventListener("pointermove", (event) => {
    const brushY =
      event.clientY -
      (event.pointerType === "touch" && tool !== "view" ? 76 : 0);
    hover = worldAt(event.clientX, brushY);
    const previous = pointers.get(event.pointerId);
    if (!previous) {
      drawBrush();
      return;
    }
    const dx = event.clientX - previous.x,
      dy = event.clientY - previous.y;
    pointers.set(event.pointerId, {
      ...previous,
      x: event.clientX,
      y: event.clientY,
    });
    if (pointers.size === 2) {
      const next = pair();
      if (gesture?.d) {
        view.pan(next.x - gesture.x, next.y - gesture.y);
        if (gesture.d > 0) view.zoomBy(next.d / gesture.d, next.x, next.y);
        view.orbit((-(next.angle - gesture.angle) * 180) / Math.PI, 0);
      }
      gesture = next;
      return;
    }
    if (pointers.size !== 1 || !gesture || gesture.spent) return;
    const moved =
      Math.hypot(
        event.clientX - previous.startX,
        event.clientY - previous.startY,
      ) > 5;
    gesture.moved ||= moved;
    if (!moved && !gesture.moved) return;
    canvas.classList.add("dragging");
    if (gesture.rotate)
      view.orbit(-dx * 0.32, Math.max(-2, Math.min(2, dy * 0.12)));
    else if (gesture.pan) view.pan(dx, dy);
    else if (performance.now() - lastPaint > 85) {
      paintAt(hover);
      lastPaint = performance.now();
      hint(event.clientX, brushY - 23, true);
    }
    drawBrush();
  });
  const release = (event: PointerEvent, cancelled = false) => {
    const pointer = pointers.get(event.pointerId);
    if (!pointer) return;
    if (pointers.size === 1 && gesture && !gesture.spent) {
      if (!cancelled && !gesture.pan)
        paintAt(
          worldAt(
            event.clientX,
            event.clientY - (event.pointerType === "touch" ? 76 : 0),
          ),
        );
      if (
        !cancelled &&
        !gesture.moved &&
        gesture.pan &&
        event.button === 0 &&
        tool === "view"
      ) {
        const actor = animals.pick(event.clientX, event.clientY);
        if (actor) {
          if (photoMode) focusAnimal(actor.id);
          else showAnimal(actor.id);
        } else {
          $("animal-card").hidden = true;
          selected = null;
        }
        if (climateView.inspect) {
          climateView.probe = worldAt(event.clientX, event.clientY);
          $("climate-probe").textContent = climateView.describe(model);
        }
      }
    }
    pointers.delete(event.pointerId);
    finishStroke();
    canvas.classList.remove("dragging");
    gesture = pointers.size ? { spent: true } : null;
    if (!pointers.size) scheduleSave();
    updates.refresh();
    updates.safePoint();
  };
  canvas.addEventListener("pointerup", (event) => release(event));
  canvas.addEventListener("pointercancel", (event) => release(event, true));
  canvas.addEventListener("lostpointercapture", (event) => {
    if (pointers.has(event.pointerId)) release(event, true);
  });
  canvas.addEventListener("pointerleave", () => {
    if (!pointers.size) {
      hover = null;
      drawBrush();
    }
  });
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      view.zoomBy(
        Math.exp(-event.deltaY * 0.0014),
        event.clientX,
        event.clientY,
      );
      scheduleSave();
    },
    { passive: false },
  );
  window.addEventListener("keydown", (event) => {
    if (controlsIntro.open) return;
    if (
      event.target instanceof Element &&
      event.target.closest('input, textarea, [contenteditable="true"]')
    )
      return;
    if (event.ctrlKey || event.metaKey) {
      if (event.key.toLowerCase() === "z") {
        event.preventDefault();
        historyMove(event.shiftKey);
      }
      return;
    }
    if (event.key === "Escape") {
      if (photoMode) setPhoto(false);
      else {
        chooseTool("view");
        panelsClose();
        $("animal-card").hidden = true;
        selected = null;
      }
    }
    if (event.key === "ArrowLeft") view.pan(40, 0);
    if (event.key === "ArrowRight") view.pan(-40, 0);
    if (event.key === "ArrowUp") view.pan(0, 40);
    if (event.key === "ArrowDown") view.pan(0, -40);
    if (event.key.toLowerCase() === "q") view.orbit(-15, 0);
    if (event.key.toLowerCase() === "e") view.orbit(15, 0);
  });
}
async function start() {
  let saved: any = null,
    saveProblem = false;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      saved = JSON.parse(raw);
      model = restore(saved.model);
    }
  } catch {
    saveProblem = true;
  }
  if (!model)
    model = exampleMode
      ? createNatureExample()
      : createModel(21, generateTerrain(21, 2));
  const offline = applyOffline(model, saved?.savedAt);
  analyse(model);
  view = createTownView(canvas, {
    ink: "half",
    pixelRatio: Math.min(1.5, devicePixelRatio),
  });
  plants = new ClimatePlants(view);
  await Promise.all([loadHabitatMaterials(view), plants.load()]);
  model.plantSpritesReady = true;
  // Keep the natural ink language, with clearer turquoise water and warm grass.
  for (const [key, value] of Object.entries({
    sea: "#83c9dd",
    seaDeep: "#69afcc",
    shallow: "#b5e4dd",
    grass: "#b7d889",
    grassSide: "#9ec67a",
    leaf: "#98c76a",
  }))
    setStyle("palette", key, value);
  setStyle("look", "hatch", 0.34);
  setStyle("look", "paper", 0.7);
  setStyle("grade", "dayChroma", 1.06);
  setStyle("grade", "nightTint", "#7a84b3");
  setStyle("grade", "nightShade", "#59658f");
  setStyle("grade", "nightContrast", 1.8);
  setStyle("grade", "nightSat", 0.8);
  signals = createSignals(model.seed);
  signals.hold("day");
  signals.holdSeason("summer");
  signals.holdWeather("clear");
  feedback = new GardenFeedback(view);
  campfire = new Campfire(view);
  climateView = new ClimateView(view);
  animals = new ZooAnimals(view, () => {
    uiDirty = true;
    frameHost.invalidate();
  });
  resize();
  rebuild();
  if (
    saved?.camera &&
    saved.portrait === innerHeight > innerWidth &&
    [
      saved.camera.yaw,
      saved.camera.pitch,
      saved.camera.zoom,
      ...(saved.camera.target ?? []),
    ].every(Number.isFinite)
  )
    view.setCamera(saved.camera);
  else overview();
  worldUI = installWorldUI(() => model, {
    close: panelsClose,
    tool: chooseTool,
    save: scheduleSave,
    focus: (x: number, z: number) => {
      chooseTool("view");
      panelsClose();
      view.setCamera({
        target: [x, 0.7, z],
        zoom: innerHeight > innerWidth ? 3.4 : 4.5,
      });
    },
    stabilize: () => {
      if (stabilizeLand(model)) {
        scheduleSave();
        worldUI.refresh();
        notice("海岸已经稳住", "预警痕迹会渐渐消退。");
      }
    },
  });
  if (offline)
    notice(
      "欢迎回来，小岛还在生长",
      `离开 ${offline.minutes} 分钟，${offline.grown} 格林木迈入新阶段。`,
    );
  $("collection-toggle").addEventListener("click", () =>
    openCollection($("collection").hidden),
  );
  $("collection-close").onclick = () => openCollection(false);
  $("growth-toggle").onclick = () =>
    togglePanel("growth-panel", "growth-toggle");
  $("residents-toggle").onclick = () =>
    togglePanel("growth-panel", "growth-toggle");
  $("collapse-growth").onclick = panelsClose;
  $("journal-open").onclick = () => openCollection(true);
  $("scene-toggle").onclick = () => togglePanel("scene-panel", "scene-toggle");
  $("scene-close").onclick = panelsClose;
  $("build-toggle").onclick = () => chooseTool("grass");
  $("build-done").onclick = () => {
    finishStroke();
    chooseTool("view");
  };
  document.querySelectorAll<HTMLButtonElement>("[data-palette]").forEach(
    (b) =>
      (b.onclick = () => {
        finishStroke();
        chooseTool(paletteTools[b.dataset.palette!]);
      }),
  );
  for (const list of [
    $("habitat-tools"),
    $("landform-tools"),
    $("powers-tools"),
  ]) {
    list.addEventListener("scroll", updateToolRail, { passive: true });
    // The map listens on its canvas; native horizontal touch scrolling stays in this rail.
    let downX = 0,
      downY = 0,
      moved = false;
    list.addEventListener("pointerdown", (e) => {
      downX = e.clientX;
      downY = e.clientY;
      moved = false;
    });
    list.addEventListener("pointermove", (e) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 8) moved = true;
    });
    list.addEventListener(
      "click",
      (e) => {
        if (moved && e.detail !== 0) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      { capture: true },
    );
  }
  window.addEventListener("resize", updateToolRail);
  const climateUI = () => {
    const e = ensureEcology(model);
    $("temperature-value").textContent = `${e.settings.temperature}°C`;
    $("humidity-toggle").textContent =
      `水汽：${e.settings.humidity < 0.4 ? "干燥" : e.settings.humidity < 0.7 ? "适中" : "充沛"}`;
    $("wind-toggle").textContent = [
      "风从西来 →",
      "风从北来 ↓",
      "风从东来 ←",
      "风从南来 ↑",
    ][e.settings.wind];
    const c = model.climate;
    $("climate-summary").textContent =
      `局地 ${c.min.toFixed(0)}～${c.max.toFixed(0)}°C · 积雪 ${c.snowy} 格\n迎风抬升增加降雨，背风坡偏干；水分与冷暖影响林木生长。`;
    if (climateView.inspect)
      $("climate-probe").textContent = climateView.describe(model);
  };
  const changeClimate = (fn: Function) => {
    history.push(snapshot(model));
    if (history.length > 30) history.shift();
    future = [];
    fn(ensureEcology(model).settings);
    ensureEcology(model).revision++;
    climateFields(model, model.environment);
    climateUI();
    scheduleSave();
    uiDirty = true;
  };
  $("temperature-down").onclick = () =>
    changeClimate((s) => (s.temperature = Math.max(-12, s.temperature - 4)));
  $("temperature-up").onclick = () =>
    changeClimate((s) => (s.temperature = Math.min(38, s.temperature + 4)));
  $("humidity-toggle").onclick = () =>
    changeClimate(
      (s) =>
        (s.humidity = s.humidity < 0.4 ? 0.55 : s.humidity < 0.7 ? 0.85 : 0.25),
    );
  $("wind-toggle").onclick = () =>
    changeClimate((s) => (s.wind = (s.wind + 1) % 4));
  refreshClimateUI = climateUI;
  $("climate-inspect").onclick = () => {
    climateView.inspect = !climateView.inspect;
    $("climate-inspect").setAttribute(
      "aria-pressed",
      String(climateView.inspect),
    );
    $("climate-probe").hidden = !climateView.inspect;
    if (climateView.inspect) {
      chooseTool("view");
      panelsClose();
      $("climate-probe").textContent =
        "蓝冷 · 红热；点击地面查看温度、降水和土壤水分";
    }
  };
  climateUI();
  if (exampleMode) {
    $("nature-example-link").textContent = "返回我的小岛 ↗";
    ($("nature-example-link") as HTMLAnchorElement).href = "index.html";
  }
  $("photo-open").onclick = () => setPhoto(true);
  $("photo-close").onclick = () => setPhoto(false);
  $("photo-zoom-in").onclick = () => view.zoomBy(1.28);
  $("photo-zoom-out").onclick = () => view.zoomBy(1 / 1.28);
  $("photo-orbit").onclick = () => view.orbit(30, 0);
  $("photo-shutter").onclick = () => {
    captureQueued = true;
    $("photo-shutter").setAttribute("disabled", "");
  };
  $("photo-again").onclick = () => ($("photo-result").hidden = true);
  $("photo-result-close").onclick = () => ($("photo-result").hidden = true);
  const ambience = saved?.ambience;
  if (["day", "dusk", "night", "run"].includes(ambience?.time)) {
    timeMode = ambience.time;
    signals.hold(timeMode);
  }
  if (["clear", "rain", "snow"].includes(ambience?.weather)) {
    weatherMode = ambience.weather;
    signals.holdWeather(weatherMode);
    signals.settleWeather();
  }
  feedback.sound = ambience?.sound !== false;
  music.setEnabled(feedback.sound);
  const ambienceUI = () => {
    document
      .querySelectorAll<HTMLElement>("[data-time]")
      .forEach((b) =>
        b.setAttribute("aria-pressed", String(b.dataset.time === timeMode)),
      );
    document
      .querySelectorAll<HTMLElement>("[data-weather]")
      .forEach((b) =>
        b.setAttribute(
          "aria-pressed",
          String(b.dataset.weather === weatherMode),
        ),
      );
    $("sound").textContent = feedback.sound ? "声音开" : "声音关";
    $("sound").setAttribute("aria-pressed", String(feedback.sound));
    $("sound").setAttribute(
      "aria-label",
      feedback.sound ? "关闭声音与音乐" : "开启声音与音乐",
    );
    $("scene-toggle").innerHTML =
      `<span data-icon="ambience">${icon(timeMode === "night" ? "moon" : timeMode === "dusk" ? "sunset" : "sun")}</span>`;
  };
  document.querySelectorAll<HTMLButtonElement>("[data-time]").forEach(
    (b) =>
      (b.onclick = () => {
        timeMode = b.dataset.time!;
        signals.glideTime(timeMode);
        ambienceUI();
        scheduleSave();
      }),
  );
  document.querySelectorAll<HTMLButtonElement>("[data-weather]").forEach(
    (b) =>
      (b.onclick = () => {
        weatherMode = b.dataset.weather!;
        signals.holdWeather(weatherMode);
        if (weatherMode === "snow")
          changeClimate((s) => (s.temperature = Math.min(s.temperature, 2)));
        ambienceUI();
        scheduleSave();
      }),
  );
  $("sound").onclick = () => {
    feedback.sound = !feedback.sound;
    music.setEnabled(feedback.sound);
    ambienceUI();
    scheduleSave();
  };
  ambienceUI();
  document.querySelectorAll<HTMLButtonElement>("[data-filter]").forEach(
    (button) =>
      (button.onclick = () => {
        filter = button.dataset.filter!;
        document
          .querySelectorAll("[data-filter]")
          .forEach((b) =>
            b.setAttribute(
              "aria-selected",
              String((b as HTMLElement).dataset.filter === filter),
            ),
          );
        paintCollection();
      }),
  );
  document
    .querySelectorAll<HTMLButtonElement>("[data-tool]")
    .forEach(
      (button) => (button.onclick = () => chooseTool(button.dataset.tool!)),
    );
  $("brush-size").onclick = () => {
    radius = radius === 1 ? 2 : radius === 2 ? 3 : 1;
    $("brush-size").textContent = ["", "小笔刷", "中笔刷", "大笔刷"][radius];
    drawBrush();
  };
  $("undo").onclick = () => historyMove();
  $("redo").onclick = () => historyMove(true);
  $("zoom-in").onclick = () => {
    view.zoomBy(1.28);
    scheduleSave();
  };
  $("zoom-out").onclick = () => {
    view.zoomBy(1 / 1.28);
    scheduleSave();
  };
  $("overview").onclick = overview;
  $("pause").onclick = () => {
    paused = !paused;
    musicSuspended();
    $("pause").setAttribute("aria-pressed", String(paused));
    $("pause").setAttribute(
      "aria-label",
      paused ? "继续动物活动" : "暂停动物活动",
    );
    $("pause").textContent = paused ? "继续" : "暂停";
  };
  installInput();
  window.addEventListener("resize", resize);
  window.addEventListener("pagehide", save);
  document.addEventListener("visibilitychange", () => {
    musicSuspended();
    if (document.hidden) {
      save();
      hiddenAt = Date.now();
    } else if (hiddenAt) {
      const result = applyOffline(model, hiddenAt);
      hiddenAt = 0;
      if (result) {
        analyse(model);
        climateView.lastRevision = -1;
        notice("小岛在悄悄生长", `${result.grown} 格林木迈入新阶段。`);
        scheduleSave();
      }
    }
    lastStamp = 0;
  });
  frameHost.start();
  if (saveProblem) notice("已为你打开一座新小岛", "上次的本机存档无法读取。");
  const diagnostics = {
    read: () => ({
      ready,
      tool,
      paused,
      animalCount: model.animals.length,
      active: model.animals.filter((a) => !a.sheltered).length,
      discovered: [...model.discovered],
      areas: { ...model.analysis.area },
      habitats: model.habitats.map((h) => ({ ...h })),
      animals: model.animals.map((a) => ({ ...a })),
      history: history.length,
      future: future.length,
      camera: view.getCamera(),
      fps,
      frames: frameCount,
      frameHost: frameHost.snapshot(),
      release: updates.snapshot(),
      execution: "main",
      loading: animals.pending.size,
      failed: [...animals.failed],
      render: view.stats(),
    }),
    project: (x: number, z: number) =>
      view.worldToScreen([x, groundY(model, x, z), z]),
  };
  (window as any).habitatPreview = diagnostics;
}
function frame(stamp: number) {
  const dt = lastStamp ? Math.min(0.1, (stamp - lastStamp) / 1000) : 0;
  lastStamp = stamp;
  // Let the first scene and its atlases finish before growth changes geometry
  // or arrivals request more sheets during the driver's first shader compile.
  if (!paused && ready) {
    signals.advance(dt);
    model.environment = {
      night: signals.time.isNight,
      rain: Math.max(signals.weather.rain, signals.weather.snow * 0.8),
      camp: campfire.site,
    };
    advance(model, dt);
  }
  if (model.topologyDirty) {
    model.topologyDirty = false;
    environmentDirty = true;
  }
  if (ready && environmentDirty && (!stroke || stamp - lastPaint > 100))
    rebuild();
  else if (ready && model.ecologyGeometryDirty && !stroke) {
    if (model.plantSpritesReady) {
      model.ecologyGeometryDirty = false;
      model.growingCells = [];
    } else if (stamp - lastGrowthBuild > 2500) rebuild(true);
  }
  for (const event of model.events.splice(0)) {
    uiDirty = true;
    saveDirty = true;
    if (event.first) {
      notice(
        `${BY_ID[event.species].name}搬进来了`,
        `${BIOME_NAMES[BY_ID[event.species].biome]}变好了，又多了一位新朋友。`,
      );
    }
  }
  climateView.refresh(model);
  campfire.update(signals);
  plants.update(model, dt);
  animals.update(model);
  view.render(signals);
  frameCount++;
  fpsFrames++;
  if (stamp - fpsStart > 1500) {
    fps = Math.round((fpsFrames * 1000) / (stamp - fpsStart));
    fpsStart = stamp;
    fpsFrames = 0;
    $("garden").dataset.fps = String(fps);
  }
  if (uiDirty) updateUI();
  if (!ready && view.started() && animals.pending.size === 0) {
    ready = true;
    $("loading").hidden = true;
    $("garden").dataset.ready = "true";
    controlsIntro.showModal();
  }
  if (toastUntil && stamp > toastUntil) {
    $("toast").hidden = true;
    toastUntil = 0;
  }
  if (ready && !paused && model.time - lastSave > 12) saveDirty = true;
  if (saveDirty && model.time - lastSave > 6 && !stroke) save();
  if (hintUntil && stamp > hintUntil) {
    $("gesture-hint").hidden = true;
    hintUntil = 0;
  }
  if (stamp - lastEcologyUI > 1200) {
    refreshClimateUI();
    refreshLifeUI();
    worldUI?.refresh();
    lastEcologyUI = stamp;
  }
  drawBrush();
  feedback.draw(brush, model, stamp, signals);
  climateView.draw(brush, model, stamp, !photoMode);
  if (captureQueued) capturePhoto();
  updates.safePoint();
}
start().catch((error) => {
  console.error(error);
  $("loading").hidden = true;
  $("fatal").hidden = false;
  $("fatal-message").textContent = error.message;
});
