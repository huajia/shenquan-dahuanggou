import { WindField } from "./grass-field.mjs";
import { grassGroundGeometry } from "./grass-ground.mjs";
import { spriteBounds } from "./height-terrain.mjs";
import { meadowSun } from "./environment-light.mjs";
import { createRasterImage } from "./raster-image.mjs";
import { runCooperativeSteps } from "./cooperative-steps.mjs";
const TAU = Math.PI * 2,
  fract = (x) => x - Math.floor(x);
export const meadowNoise = (a, b = 0) =>
  fract(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);
const colors = [
  "#587b51",
  "#6e8e5d",
  "#86a369",
  "#99b577",
  "#aec78a",
  "#c1d39b",
];
const litPalettes = [-0.45, 0, 0.7].map((bend) =>
  colors.map((base, color) => {
    const normal = meadowSun.leafNormal(bend);
    return [
      meadowSun.shade(colors[Math.min(5, color + 2)], normal),
      meadowSun.shade(base, normal),
      meadowSun.shade(
        colors[color % 2],
        { x: 0, y: 1, z: 0 },
        { occlusion: 0.35 },
      ),
    ];
  }),
);
const groundCaches = new WeakMap();
const qualityStates = new WeakMap();
export function meadowQuality(
  stage,
  now = globalThis.performance?.now?.() ?? 0,
) {
  if (stage.visualQuality) {
    const mode = stage.visualQuality.id === "economy" ? "economy" : "full";
    qualityStates.set(stage, { mode });
    return mode;
  }
  let q = qualityStates.get(stage);
  if (!q || !q.samples) {
    q = { mode: "full", last: now, samples: [], seen: 0 };
    qualityStates.set(stage, q);
  } else {
    const gap = now - q.last;
    q.last = now;
    q.seen++;
    if (q.seen > 8 && gap > 0 && gap < 500) {
      q.samples.push(gap);
      if (q.samples.length > 9) q.samples.shift();
      if (
        q.samples.length >= 5 &&
        [...q.samples].sort((a, b) => a - b)[Math.floor(q.samples.length / 2)] >
          85
      )
        q.mode = "economy";
    }
  }
  return q.mode;
}
export const grassBladeTemplates = Object.freeze(
  Array.from({ length: 3 }, (_, variant) =>
    Object.freeze(
      Array.from({ length: 30 }, (_, i) =>
        Object.freeze({
          r: meadowNoise(i + variant * 43, 1),
          root: 84 + meadowNoise(i + variant * 71, 2) * 78,
          y: 101 + meadowNoise(i, variant + 6) * 9,
          height: 26 + meadowNoise(i + variant * 97, 3) * 61,
          width: 1.3 + meadowNoise(i + variant * 43, 1) * 2.4,
        }),
      ),
    ),
  ),
);
function flowers(c, p) {
  if (p.seed <= 0.955) return;
  for (let j = 0; j < 3; j++) {
    const x = p.x + (j - 1) * p.w * 0.08,
      y = p.y - p.h * (0.4 + j * 0.08),
      bend = p.wave * p.h * 0.28;
    c.strokeStyle = "#647f51";
    c.lineWidth = 0.7;
    c.beginPath();
    c.moveTo(x, p.y - 2);
    c.quadraticCurveTo(x, y + 10, x + bend, y);
    c.stroke();
    c.fillStyle = j % 2 ? "#eecbd0" : "#e7e4cf";
    for (let k = 0; k < 5; k++) {
      const a = (k * TAU) / 5;
      c.beginPath();
      c.ellipse(
        x + bend + Math.cos(a) * 2,
        y + Math.sin(a) * 2,
        2.2,
        1.5,
        a,
        0,
        TAU,
      );
      c.fill();
    }
    c.fillStyle = "#c8b76b";
    c.beginPath();
    c.ellipse(x + bend, y, 1.3, 1.3, 0, 0, TAU);
    c.fill();
  }
}
function freezeFieldPose(stage, canvas) {
  return createRasterImage(canvas);
}
function releasePose(pose) {
  pose?.dispose();
}
function releasePoseCache(cache) {
  cache.controller?.abort();
  cache.frames.forEach(releasePose);
  if (cache.working) cache.working.width = cache.working.height = 1;
}
function drawBatch(c, group, bounds) {
  c.fillStyle = "rgba(32,57,51,.08)";
  c.beginPath();
  for (const p of group) {
    if (p.ground?.shadow) {
      p.ground.shadow.forEach((v, i) =>
        i ? c.lineTo(v.x, v.y) : c.moveTo(v.x, v.y),
      );
      c.closePath();
      continue;
    }
    const reach = p.h * (0.14 + 0.1 * Math.max(0, p.bend));
    const cx = p.x + reach * 0.62,
      cy = p.y + reach * 0.18,
      rx = p.w * 0.22 + reach * 0.6,
      ry = p.h * 0.065;
    c.moveTo(cx + Math.cos(0.27) * rx, cy + Math.sin(0.27) * rx);
    c.ellipse(cx, cy, rx, ry, 0.27, 0, TAU);
  }
  c.fill();
  for (const p of group)
    p.lightBand = Math.min(
      2,
      Math.floor(
        (meadowSun.incidence(meadowSun.leafNormal(p.bend)) * 0.55 +
          meadowSun.incidence(p.normal ?? { x: 0, y: 1, z: 0 }) * 0.45) *
          (1 - (p.occlusion ?? 0) * 0.7) *
          3,
      ),
    );
  for (let light = 0; light < 3; light++)
    for (let color = 0; color < 6; color++) {
      const palette = litPalettes[light][color],
        g = c.createLinearGradient(0, bounds.y - bounds.h, 0, bounds.y);
      g.addColorStop(0, palette[0]);
      g.addColorStop(0.6, palette[1]);
      g.addColorStop(1, palette[2]);
      c.fillStyle = g;
      c.beginPath();
      for (const p of group) {
        if (p.lightBand !== light) continue;
        for (let i = color; i < p.count; i += 6) {
          const b = grassBladeTemplates[p.variant][i],
            root = p.ground?.roots[i],
            sx = root?.unit ?? p.w / 288,
            sy = p.h / 112,
            x = root?.x ?? p.x + (b.root - 144) * sx,
            y = root?.y ?? p.y + (b.y - 112) * sy,
            height =
              (root?.height ?? b.height * sy) * (1 - Math.abs(p.bend) * 0.13),
            width = root?.width ?? b.width * sx,
            tip = x + (p.bend * b.height * 0.95 + (b.r - 0.5) * 19) * sx;
          c.moveTo(x - width, y);
          c.bezierCurveTo(
            x - width + p.bend * 3 * sx,
            y - height * 0.25,
            tip - width * 1.3,
            y - height * 0.74,
            tip,
            y - height,
          );
          c.bezierCurveTo(
            tip + width * 0.2,
            y - height * 0.67,
            x + width + p.bend * 4 * sx,
            y - height * 0.2,
            x + width,
            y,
          );
          c.closePath();
        }
      }
      c.fill();
    }
  for (const p of group) flowers(c, p);
}
// Stable world roots and analytic deformation; six combined paths per depth
// batch avoid thousands of image blits and never animate an offscreen canvas.
export class MeadowField {
  constructor({
    wind = new WindField({ wavelength: 340, speed: 1.15 }),
    density = 0.55,
    spread = 3.9,
    bladeAspect = 0.43,
  } = {}) {
    if (!Number.isFinite(density) || density < 0.2 || density > 1.2)
      throw Error("Invalid meadow density");
    Object.assign(this, { wind, density, spread, bladeAspect });
    this.layoutKey = "";
    this.patches = [];
    this.stats = {};
    this.poseCache = new Map();
    this.groundCache = new WeakMap();
  }
  layout(stage) {
    const pad = stage.paddingX || 0,
      key = [
        stage.height,
        pad,
        stage.camera.cy,
        stage.camera.focal,
        this.density,
      ].join(":");
    if (key === this.layoutKey) return;
    this.layoutKey = key;
    this.groundCache = new WeakMap();
    for (const cache of this.poseCache.values()) releasePoseCache(cache);
    this.poseCache.clear();
    releasePose(this.economyCache?.pose);
    this.economyCache = null;
    this.patches = [];
    let row = 0;
    const h = stage.height,
      start = stage.camera.cy + 27;
    for (
      let y = start;
      y < Math.min(h + 1000, stage.camera.cy + (145 * stage.camera.focal) / 70);

    ) {
      const depth = Math.min(1, (y - start) / (h - start)),
        spacing = (12 + depth * 24) / this.density;
      let col = 0;
      for (let x = -pad - 65; x < 390 + pad + 65; x += spacing) {
        const py = y + (meadowNoise(col, row) * 0.7 - 0.35) * spacing,
          px = x + (meadowNoise(row, col + 17) - 0.5) * spacing * 0.75,
          root = stage.inverseGround(px, py);
        this.patches.push({
          x: root.x,
          z: root.z,
          variant: (row + col) % 3,
          span:
            (spacing * this.spread) /
            Math.max(0.1, stage.project(root.x, -145, root.z).scale),
          seed: meadowNoise(row + 2, col + 9),
        });
        col++;
      }
      y += Math.max(5, spacing * 0.53);
      row++;
    }
    this.patches.sort((a, b) => b.z - a.z);
  }
  groundFor(stage, patch, terrain) {
    let cached = this.groundCache.get(patch);
    if (
      !cached ||
      cached.terrain !== terrain ||
      cached.revision !== terrain?.cacheKey
    ) {
      cached = {
        terrain,
        revision: terrain?.cacheKey,
        value: grassGroundGeometry(
          stage,
          patch,
          grassBladeTemplates[patch.variant],
          terrain,
          this.bladeAspect,
        ),
      };
      this.groundCache.set(patch, cached);
    }
    return cached.value;
  }
  economyBackdrop(stage, terrain) {
    const key =
      this.layoutKey +
      ":" +
      (terrain?.cacheKey ?? JSON.stringify(terrain?.heights ?? null));
    if (this.economyCache?.key === key) return this.economyCache.pose.image;
    const canvas = stage.canvas.ownerDocument.createElement("canvas"),
      pad = stage.paddingX || 0;
    canvas.width = Math.ceil(390 + 2 * pad);
    canvas.height = Math.ceil(stage.height);
    const c = canvas.getContext("2d");
    c.translate(pad, 0);
    paintMeadowGround({ ...stage, ctx: c }, 0, true);
    terrain?.paint?.(stage, c, { layer: "all" });
    const rows = [];
    for (const patch of this.patches) {
      if (terrain?.surfaceVisible?.(stage, patch.x, patch.z) === false)
        continue;
      const ground = terrain?.landing(patch.x, patch.z) ?? {
          x: patch.x,
          y: -145,
          z: patch.z,
        },
        p = stage.project(ground.x, ground.y, ground.z),
        w = patch.span * p.scale,
        h = w * this.bladeAspect;
      if (p.x + w < -pad || p.x - w > 390 + pad || p.y - h > stage.height)
        continue;
      const wave = this.wind.sample(patch.x, patch.z, 0);
      const count = Math.floor(
        30 * (terrain?.grassDensityAt?.(patch.x, patch.z) ?? 1),
      );
      if (count > 0)
        rows.push({
          ...patch,
          ground: this.groundFor(stage, patch, terrain),
          occlusion: terrain?.occlusionAt?.(patch.x, patch.z) ?? 0,
          normal: terrain?.normalAt?.(patch.x, patch.z),
          x: p.x,
          y: p.y,
          w,
          h,
          wave,
          bend: 0.37 + wave * 0.61,
          count,
        });
    }
    for (let k = 0; k < rows.length; k += 18) {
      const group = rows.slice(k, k + 18),
        bottom = Math.max(...group.map((p) => p.y)),
        top = Math.min(...group.map((p) => p.y - p.h));
      drawBatch(c, group, { y: bottom, h: bottom - top });
    }
    this.economyCache = { key, pose: freezeFieldPose(stage, canvas) };
    return this.economyCache.pose.image;
  }
  submit(
    stage,
    { time = 0, terrain = null, focus = null, layer = "all", splitZ = 55 } = {},
  ) {
    this.layout(stage);
    const pad = stage.paddingX || 0,
      records = [];
    let culled = 0,
      occluding = 0,
      blades = 0;
    for (const patch of this.patches) {
      if (
        (layer === "back" && patch.z <= splitZ) ||
        (layer === "front" && patch.z > splitZ)
      )
        continue;
      if (terrain?.surfaceVisible?.(stage, patch.x, patch.z) === false) {
        culled++;
        continue;
      }
      const ground = terrain?.landing(patch.x, patch.z) ?? {
          x: patch.x,
          y: -145,
          z: patch.z,
        },
        p = stage.project(ground.x, ground.y, ground.z),
        w = patch.span * p.scale,
        h = w * this.bladeAspect,
        bounds = { x: p.x, y: p.y, w: w * 1.6, h: h * 1.15 };
      if (
        bounds.x + bounds.w / 2 < -pad ||
        bounds.x - bounds.w / 2 > 390 + pad ||
        bounds.y < 0 ||
        bounds.y - bounds.h > stage.height
      ) {
        culled++;
        continue;
      }
      const wave = this.wind.sample(patch.x, patch.z, time),
        longWave = Math.sin(patch.x * 0.006 + patch.z * 0.009 - time * 0.00072),
        bend = 0.37 + wave * 0.61 + longWave * 0.09,
        r = spriteBounds(bounds),
        f = focus ? spriteBounds(focus) : null,
        blocked =
          !!f &&
          patch.z < focus.z &&
          r.left < f.right &&
          r.right > f.left &&
          r.top < f.bottom &&
          r.bottom > f.top,
        alpha = blocked ? 0.22 : 1,
        count = Math.floor(
          (p.y < stage.camera.cy + 75 ? 18 : 30) *
            (terrain?.grassDensityAt?.(patch.x, patch.z) ?? 1),
        );
      if (count <= 0) continue;
      if (blocked) occluding++;
      blades += count;
      records.push({
        ...patch,
        ground: this.groundFor(stage, patch, terrain),
        occlusion: terrain?.occlusionAt?.(patch.x, patch.z) ?? 0,
        normal: terrain?.normalAt?.(patch.x, patch.z),
        worldX: patch.x,
        worldZ: patch.z,
        x: p.x,
        y: p.y,
        w,
        h,
        wave,
        bend,
        alpha,
        count,
        bounds,
      });
      const entry = records.at(-1);
      if (entry.ground) entry.bounds = entry.ground.bounds;
    }
    const economy = qualityStates.get(stage)?.mode === "economy",
      liveRecords = economy
        ? records.filter((p, i) => layer === "front" && i % 12 === 0)
        : records;
    const groups = [];
    for (const p of liveRecords) {
      let group = groups.at(-1);
      if (!group || group.length >= 18 || group[0].alpha !== p.alpha) {
        group = [];
        groups.push(group);
      }
      group.push(p);
    }
    let cached = false;
    if (!economy && records.length && stage.canvas?.ownerDocument) {
      const key =
          layer +
          ":" +
          (terrain?.cacheKey ?? JSON.stringify(terrain?.heights ?? null)) +
          ":" +
          JSON.stringify(focus ?? null),
        bounds = {
          left: -pad,
          top: Math.max(
            0,
            Math.min(...records.map((p) => p.bounds.y - p.bounds.h)),
          ),
          right: 390 + pad,
          bottom: Math.min(
            stage.height,
            Math.max(...records.map((p) => p.bounds.y)),
          ),
        };
      let cache = this.poseCache.get(key);
      if (!cache) {
        const width = Math.ceil(bounds.right - bounds.left),
          height = Math.ceil(bounds.bottom - bounds.top),
          frames = [],
          period = (TAU * 1000) / this.wind.speed;
        cache = {
          frames,
          bounds,
          period,
          width,
          height,
          ready: false,
          controller: new AbortController(),
          working: null,
        };
        if (this.poseCache.size >= 6) {
          const oldest = this.poseCache.keys().next().value;
          releasePoseCache(this.poseCache.get(oldest));
          this.poseCache.delete(oldest);
        }
        this.poseCache.set(key, cache);
        const own = cache,
          wind = this.wind;
        function* prepare() {
          for (let i = 0; i < 8; i++) {
            const canvas = stage.canvas.ownerDocument.createElement("canvas");
            own.working = canvas;
            canvas.width = width;
            canvas.height = height;
            const c = canvas.getContext("2d"),
              at = (i / 8) * period;
            c.translate(-bounds.left, -bounds.top);
            for (const base of groups) {
              const row = base.map((p) => {
                  const wave = wind.sample(p.worldX, p.worldZ, at),
                    longWave = Math.sin(
                      p.worldX * 0.006 +
                        p.worldZ * 0.009 -
                        at * wind.speed * 0.001,
                    );
                  return {
                    ...p,
                    wave,
                    bend: 0.37 + wave * 0.61 + longWave * 0.09,
                  };
                }),
                top = Math.min(...row.map((p) => p.y - p.h)),
                bottom = Math.max(...row.map((p) => p.y));
              c.globalAlpha = row[0].alpha;
              drawBatch(c, row, { y: bottom, h: bottom - top });
              yield;
            }
            frames.push(freezeFieldPose(stage, canvas));
            own.working = null;
            yield;
          }
          own.ready = true;
        }
        void runCooperativeSteps(prepare(), {
          signal: own.controller.signal,
          document: stage.canvas.ownerDocument,
        }).catch((error) => {
          if (!own.controller.signal.aborted) {
            own.error = String(error.message || error);
            releasePoseCache(own);
          }
        });
      }
      if (cache.ready) {
        const phase =
            ((((time % cache.period) + cache.period) % cache.period) /
              cache.period) *
            cache.frames.length,
          a = Math.floor(phase),
          b = (a + 1) % cache.frames.length,
          mix = phase - a,
          box = cache.bounds,
          f = focus && layer === "front" ? spriteBounds(focus) : null;
        const paint = (c, opacity) => {
          c.globalAlpha = opacity;
          c.drawImage(
            cache.frames[a].image,
            box.left,
            box.top,
            cache.width,
            cache.height,
          );
          if (mix > 0.005) {
            c.globalAlpha = opacity * mix;
            c.drawImage(
              cache.frames[b].image,
              box.left,
              box.top,
              cache.width,
              cache.height,
            );
          }
        };
        stage.queueDraw({
          z: records.at(-1).z,
          bounds: {
            x: (box.left + box.right) / 2,
            y: box.bottom,
            w: cache.width,
            h: cache.height,
          },
          draw: (c) => paint(c, 1),
        });
        cached = true;
      }
    }
    if (!cached)
      for (const group of groups) {
        const l = Math.min(...group.map((p) => p.bounds.x - p.bounds.w / 2)),
          r = Math.max(...group.map((p) => p.bounds.x + p.bounds.w / 2)),
          t = Math.min(...group.map((p) => p.bounds.y - p.bounds.h)),
          b = Math.max(...group.map((p) => p.bounds.y)),
          bounds = { x: (l + r) / 2, y: b, w: r - l, h: b - t };
        stage.queueDraw({
          z: group.at(-1).z,
          bounds,
          alpha: group[0].alpha,
          blur: 0,
          draw: (c) => drawBatch(c, group, bounds),
        });
      }
    this.stats = {
      updated: records.length,
      culled,
      occluding,
      submitted: cached ? 1 : groups.length,
      total: this.patches.length,
      layer,
      blades,
      liveBlades: liveRecords.reduce((n, p) => n + p.count, 0),
      batches: groups.length,
      mode: economy
        ? "static-distance-live-near"
        : cached
          ? "cached-field-poses"
          : "batched-path",
      quality: economy ? "economy" : "full",
      continuousDeformation: true,
      bladeRootsFollowTerrain: !!terrain?.landing,
      groundProjectedShadows: !!terrain?.landing,
      normalLighting: true,
      castShadows: true,
      cachedPoses: cached ? 8 : 0,
      nativePoses: [...this.poseCache.values()].reduce(
        (n, c) => n + c.frames.filter((p) => p.native).length,
        0,
      ),
      cacheBytes: [...this.poseCache.values()].reduce(
        (n, c) => n + c.width * c.height * c.frames.length * 4,
        0,
      ),
    };
    return { ...this.stats };
  }
  dispose() {
    for (const cache of this.poseCache.values()) releasePoseCache(cache);
    this.poseCache.clear();
    releasePose(this.economyCache?.pose);
    this.economyCache = null;
    this.layoutKey = "";
  }
}

export function drawMeadowGround(stage, time = 0, { backdrop = null } = {}) {
  if (backdrop) {
    stage.ctx.drawImage(
      backdrop,
      -(stage.paddingX || 0),
      0,
      390 + 2 * (stage.paddingX || 0),
      stage.height,
    );
    paintMeadowGround(stage, time, false);
    return;
  }
  const key = [stage.height, stage.paddingX || 0, stage.camera.cy].join(":");
  let cache = groundCaches.get(stage);
  if (stage.canvas?.ownerDocument) {
    if (!cache || cache.key !== key) {
      const canvas = stage.canvas.ownerDocument.createElement("canvas");
      canvas.width = Math.ceil(390 + 2 * (stage.paddingX || 0));
      canvas.height = Math.ceil(stage.height);
      const ctx = canvas.getContext("2d");
      ctx.translate(stage.paddingX || 0, 0);
      paintMeadowGround({ ...stage, ctx }, 0, true);
      cache = { key, pose: freezeFieldPose(stage, canvas) };
      groundCaches.set(stage, cache);
    }
    stage.ctx.drawImage(
      cache.pose.image,
      -(stage.paddingX || 0),
      0,
      390 + 2 * (stage.paddingX || 0),
      stage.height,
    );
    paintMeadowGround(stage, time, false);
    return;
  }
  paintMeadowGround(stage, time, true);
}
function paintMeadowGround(stage, time, base) {
  const c = stage.ctx,
    pad = stage.paddingX || 0,
    h = stage.height,
    horizon = stage.camera.cy + 22,
    w = 390 + 2 * pad;
  if (base) {
    let g = c.createLinearGradient(0, 0, 0, horizon + 100);
    g.addColorStop(0, "#d9d9df");
    g.addColorStop(0.52, "#f1e9d9");
    g.addColorStop(1, "#becb9d");
    c.fillStyle = g;
    c.fillRect(-pad, 0, w, h);
    const halo = c.createRadialGradient(48, 105, 2, 48, 105, 215);
    halo.addColorStop(0, "#fff4cb88");
    halo.addColorStop(1, "#fff4cb00");
    c.fillStyle = halo;
    c.fillRect(-pad, 0, w, horizon + 100);
    g = c.createLinearGradient(0, horizon + 5, 0, h);
    g.addColorStop(0, "#91ac75");
    g.addColorStop(0.35, "#74995f");
    g.addColorStop(1, "#506e48");
    c.fillStyle = g;
    c.fillRect(-pad, horizon + 40, w, h);
    return;
  }
  // Wide translucent ribbons give wind a readable scale beyond individual tips.
  for (let i = 0; i < 6; i++) {
    const y =
      horizon +
      45 +
      (i * (h - horizon)) / 5 +
      Math.sin(time * 0.00075 + i) * 10;
    c.fillStyle = i % 2 ? "#d2dd9b0c" : "#254a360b";
    c.beginPath();
    c.moveTo(-pad, y);
    c.bezierCurveTo(70, y - 22, 265, y + 24, 390 + pad, y - 16);
    c.lineTo(390 + pad, y + 20);
    c.bezierCurveTo(265, y + 55, 70, y + 8, -pad, y + 31);
    c.closePath();
    c.fill();
  }
}

export function drawMeadowPetals(stage, time, { front = false } = {}) {
  const c = stage.ctx,
    pad = stage.paddingX || 0,
    h = stage.height,
    w = 390 + 2 * pad,
    count = front ? 12 : 19,
    detail = Math.max(0.2, Math.min(1, stage.visualQuality?.detail ?? 1));
  for (let i = 0; i < count; i++) {
    const seed = i + (front ? 91 : 0),
      speed = front ? 0.022 : 0.009,
      phase = time * speed + meadowNoise(seed, 8) * w * 2,
      x = fract(phase / (w + 90)) * (w + 90) - pad - 45,
      y =
        120 +
        fract(meadowNoise(seed, 6) + time * (front ? 0.000021 : 0.000009)) *
          (h - 110),
      size = (front ? 3 : 1.4) + meadowNoise(seed, 3) * (front ? 2.5 : 1.5),
      angle = time * 0.0008 + seed;
    const opacity = Math.max(0, Math.min(1, count * detail - i));
    if (!opacity) continue;
    c.save();
    c.translate(x, y + Math.sin(time * 0.0013 + seed) * 8);
    c.rotate(angle);
    c.globalAlpha = (front ? 0.55 : 0.45) * opacity;
    c.fillStyle = ["#f3d6d5", "#e8e5c2", "#d9d8ed"][i % 3];
    c.beginPath();
    c.ellipse(0, 0, size * 0.58, size, 0, 0, TAU);
    c.fill();
    c.restore();
  }
}
