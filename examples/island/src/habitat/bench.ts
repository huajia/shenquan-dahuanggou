import { createTownView } from "@/render";
import { createSignals } from "@/life/signals";
import {
  createModel,
  analyse,
  advance,
  paint,
  SIDE,
  TOTAL,
  TILE,
  SPECIES,
} from "./model.mjs";
import { cityWorld } from "./city-world";
import { ZooAnimals } from "./animals";

const $ = (id: string) => document.getElementById(id)!;
const canvas = $("bench-canvas") as HTMLCanvasElement;
const BENCH_WIDTH = 1280,
  BENCH_HEIGHT = 720;
// Hold the GPU workload constant when the browser viewport changes its DPR.
const view = createTownView(canvas, { ink: "half", pixelRatio: 1.5 });
view.resize(BENCH_WIDTH, BENCH_HEIGHT);
view.setCamera({
  yaw: 25,
  pitch: 48,
  zoom: 1.1,
  target: [SIDE / 2, 0, SIDE / 2],
});
const signals = createSignals(21);
signals.hold("day");
signals.holdSeason("summer");
signals.holdWeather("clear");
const animals = new ZooAnimals(view),
  raw = { height: new Uint8Array(TOTAL).fill(1) };
const experimental =
    typeof (window as any).habitatBenchmarkWorld === "function",
  scale = SIDE / 48;
let model = createModel(21, raw),
  running = false,
  active: any = null,
  frame = 0,
  previous = 0,
  rows: any[] = [],
  environment: any = {},
  reportFailed = false,
  designRun = false;
// A short repeatable check of the supported design population after UI changes.
if (!experimental) {
  const button = document.createElement("button");
  button.id = "run-capacity";
  button.textContent = "复核 1,536 只设计规模";
  $("run-low").after(button);
  button.onclick = () => run(false, false, true);
}
const rectangle = (x: number, z: number, w: number, h: number) => {
  x = Math.round(x * scale);
  z = Math.round(z * scale);
  w = Math.round(w * scale);
  h = Math.round(h * scale);
  return Array.from(
    { length: w * h },
    (_, n) => (z + Math.floor(n / w)) * SIDE + x + (n % w),
  );
};
// A broad, populated park with 4 connected habitat regions, trees, pond edges,
// paths and the keeper's house. This is deliberately busier than a new game.
for (let i = 0; i < TOTAL; i++) {
  const x = i % SIDE,
    z = Math.floor(i / SIDE);
  model.cells[i] =
    x >= 4 * scale && x < 44 * scale && z >= 4 * scale && z < 44 * scale
      ? TILE.bare
      : TILE.sea;
  model.heights[i] = model.cells[i] ? 1 : 0;
}
paint(model, rectangle(5, 5, 23, 19), "grass");
paint(model, rectangle(29, 5, 14, 19), "forest");
paint(model, rectangle(5, 26, 23, 17), "water");
paint(model, rectangle(29, 26, 14, 17), "rock");
analyse(model);
const city = experimental
  ? (window as any).habitatBenchmarkWorld(model)
  : cityWorld(model);
view.setTown(city.shape, city.dressing);
for (const spec of SPECIES) animals.ensure(spec.id);
const gl = (window as any).__lcRenderer.getContext() as WebGL2RenderingContext;
const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
const pending: any[] = [];
let gpuValues: number[] = [];
const percentile = (numbers: number[], p: number) => {
  const sorted = [...numbers].sort((a, b) => a - b);
  return (
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0
  );
};
const summary = (numbers: number[]) => ({
  mean: numbers.reduce((a, b) => a + b, 0) / Math.max(1, numbers.length),
  p50: percentile(numbers, 0.5),
  p95: percentile(numbers, 0.95),
  p99: percentile(numbers, 0.99),
  max: Math.max(0, ...numbers),
});
function population(count: number, single = false) {
  model.animals = [];
  model.events = [];
  model.arrivalIn = 1e9;
  for (let n = 0; n < count; n++) {
    const spec = SPECIES[single ? 0 : n % SPECIES.length],
      region = model.analysis.largest[spec.biome],
      i = region[(n * 71 + Math.floor(n / 24) * 17) % region.length];
    model.animals.push({
      id: n + 1,
      species: spec.id,
      x: (i % SIDE) + 0.25 + (n % 6) * 0.08,
      z: Math.floor(i / SIDE) + 0.3 + (n % 5) * 0.08,
      coat: Math.floor(n / SPECIES.length) % 6,
      heading: (n * 0.618) % 1,
      phase: (n * 0.382) % 1,
      wait: 0,
      move: null,
      sheltered: false,
      arrived: 0,
    });
  }
  model.nextId = count + 1;
  analyse(model);
  model.arrivalIn = 1e9;
  animals.update(model);
}
async function persist() {
  const data = {
    at: new Date().toISOString(),
    fixture: experimental
      ? "expanded-terrain"
      : designRun
        ? "journal-design-check"
        : "production-park",
    sceneVersion: "journal-v1",
    environment,
    map: {
      side: SIDE,
      cells: TOTAL,
      land: model.cells.filter((c) => c !== TILE.sea).length,
      trees: city.shape.structures.size,
    },
    rows,
  };
  try {
    const response = await fetch("/__habitat_benchmark", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!response.ok) throw Error("Report write failed");
  } catch (error) {
    reportFailed = true;
    console.error(error);
  }
}
function table() {
  $("results").innerHTML = rows
    .map(
      (r) =>
        `<tr><td>${r.label}</td><td>${r.count}</td><td>${r.submit.mean.toFixed(2)}</td><td>${r.submit.p95.toFixed(2)}</td><td>${r.sim.p95.toFixed(2)}</td><td>${r.upload.p95.toFixed(2)}</td><td>${r.total.p95.toFixed(2)}</td><td>${r.fps.toFixed(1)}</td><td>${r.gpu.p95 ? r.gpu.p95.toFixed(2) : "不支持"}</td></tr>`,
    )
    .join("");
}
function submittedInstances() {
  return [...animals.layers.values()].reduce(
    (n, l) =>
      n +
      Math.min(
        l.geometry.instanceCount,
        (l.geometry as any)._maxInstanceCount ?? Infinity,
      ),
    0,
  );
}
async function measure(
  count: number,
  label: string,
  single = false,
  zoom = 1.1,
) {
  population(count, single);
  gpuValues = [];
  return await new Promise<void>((resolve) => {
    active = {
      count,
      label,
      single,
      zoom,
      warmup: 90,
      left: 240,
      sim: [],
      upload: [],
      submit: [],
      total: [],
      gaps: [],
      resolve,
    };
    $("status").textContent =
      `${label}：${count.toLocaleString()} 只，预热后采样 240 帧…`;
  });
}
async function run(single = false, low = false, design = false) {
  if (running) return;
  running = true;
  designRun = design;
  reportFailed = false;
  document.querySelectorAll("button").forEach((b) => (b.disabled = true));
  if (low) {
    view.resize(
      Math.floor(BENCH_WIDTH * 0.75),
      Math.floor(BENCH_HEIGHT * 0.75),
    );
  }
  try {
    while (!view.started() || animals.pending.size) {
      $("status").textContent = "等待场景着色器和动物图集完成，尚未采样…";
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    for (const n of design
      ? [1536]
      : experimental
        ? [384, 1536]
        : [144, 1536, 6144, 12288, 24576, 61440]) {
      await measure(
        n,
        experimental
          ? `${SIDE}×${SIDE}扩图全景`
          : single
            ? "单物种全景"
            : low
              ? "24种低分辨率"
              : "24种全景",
        single,
      );
      const r = rows.at(-1);
      if (r.submittedInstances !== n)
        throw Error(
          `Requested ${n}, renderer accepted ${r.submittedInstances}`,
        );
      await persist();
      // Stop after a large herd exceeds the budget; keep extreme runs bounded.
      if (r.fps < 18 || r.total.p95 > 40 || (n >= 12288 && r.submit.p95 > 3))
        break;
    }
    if (!single && !low)
      for (const n of design ? [1536] : experimental ? [1536] : [1536, 6144]) {
        await measure(
          n,
          experimental ? `${SIDE}×${SIDE}扩图近景` : "24种近景移动",
          false,
          3.5 * scale,
        );
        await persist();
      }
    $("status").textContent = reportFailed
      ? "采样完成，报告写入失败；请重启本地预览服务后重试。"
      : "完成。报告已保存至工程 work/ 目录";
  } catch (error) {
    console.error(error);
    $("status").textContent = "测试出错：" + String(error);
  } finally {
    running = false;
    active = null;
    document.querySelectorAll("button").forEach((b) => (b.disabled = false));
    if (low) view.resize(BENCH_WIDTH, BENCH_HEIGHT);
  }
}
$("run").onclick = () => run();
$("run-dense").onclick = () => run(true);
$("run-low").onclick = () => run(false, true);
function pollGpu() {
  if (!timer) return;
  while (pending.length) {
    const p = pending[0];
    if (!gl.getQueryParameter(p.query, gl.QUERY_RESULT_AVAILABLE)) break;
    pending.shift();
    if (
      !gl.getParameter(timer.GPU_DISJOINT_EXT) &&
      p.sample &&
      active === p.owner
    )
      gpuValues.push(gl.getQueryParameter(p.query, gl.QUERY_RESULT) / 1e6);
    gl.deleteQuery(p.query);
  }
}
function tick(stamp: number) {
  const dt = previous ? Math.min(0.1, (stamp - previous) / 1000) : 1 / 60,
    gap = previous ? stamp - previous : 16.67;
  previous = stamp;
  frame++;
  pollGpu();
  const t0 = performance.now();
  signals.advance(dt);
  advance(model, dt);
  const t1 = performance.now();
  const a = active;
  if (a)
    view.setCamera({
      yaw: 25 + Math.sin(frame * 0.013) * 18,
      pitch: 48,
      zoom: a.zoom,
      target: [
        SIDE / 2 + Math.sin(frame * 0.009) * 4 * scale,
        0,
        SIDE / 2 + Math.cos(frame * 0.011) * 3 * scale,
      ],
    });
  animals.update(model);
  const t2 = performance.now();
  let query: any = null;
  if (timer && a && frame % 8 === 0 && pending.length < 8) {
    query = gl.createQuery();
    gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
  }
  view.render(signals);
  const t3 = performance.now();
  if (frame % 60 === 0) {
    document.body.dataset.rendererStarted = String(view.started());
    document.body.dataset.pendingAtlases = String(animals.pending.size);
    document.body.dataset.drawCalls = String(view.stats().drawCalls);
    if (!view.started())
      $("status").textContent = "等待 GPU 着色器编译，尚未开始有效绘制采样…";
  }
  if (query) {
    gl.endQuery(timer.TIME_ELAPSED_EXT);
    pending.push({ query, owner: a, sample: a.warmup <= 0 });
  }
  if (a && view.started() && animals.pending.size === 0) {
    if (a.warmup > 0) a.warmup--;
    else {
      a.sim.push(t1 - t0);
      a.upload.push(t2 - t1);
      a.submit.push(t3 - t2);
      a.total.push(t3 - t0);
      a.gaps.push(gap);
      a.left--;
      if (a.left === 0) {
        rows.push({
          label: a.label,
          count: a.count,
          mapSide: SIDE,
          frames: a.gaps.length,
          sim: summary(a.sim),
          upload: summary(a.upload),
          submit: summary(a.submit),
          total: summary(a.total),
          frame: summary(a.gaps),
          fps: 1000 / (a.gaps.reduce((x, y) => x + y, 0) / a.gaps.length),
          gpu: summary(gpuValues),
          gpuSamples: gpuValues.length,
          drawCalls: view.stats().drawCalls,
          triangles: view.stats().triangles,
          instances: [...animals.layers.values()].reduce(
            (n, l) => n + l.geometry.instanceCount,
            0,
          ),
          submittedInstances: submittedInstances(),
        });
        active = null;
        table();
        a.resolve();
      }
    }
  }
  if (!environment.gpu && view.started() && animals.pending.size === 0) {
    environment = {
      gpu: view.gpu(),
      userAgent: navigator.userAgent,
      width: BENCH_WIDTH,
      height: BENCH_HEIGHT,
      viewport: { width: innerWidth, height: innerHeight },
      renderWidth: canvas.width,
      renderHeight: canvas.height,
      devicePixelRatio,
      quality: view.quality(),
      hardwareConcurrency: navigator.hardwareConcurrency,
      timerQuery: !!timer,
      atlasCount: animals.atlases.size,
      failed: [...animals.failed],
      textureBytes: [...animals.atlases.values()].reduce(
        (n, a) => n + a.texture.image.width * a.texture.image.height * 4,
        0,
      ),
    };
    $("environment").textContent = JSON.stringify(environment);
    $("status").textContent = "准备就绪。24 种图集已加载，点击运行开始。";
  }
  requestAnimationFrame(tick);
}
population(144);
requestAnimationFrame(tick);
