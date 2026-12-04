import { ensureCanvasPaths, canvasResolution } from "./canvas-compat.mjs";
import { drawPatch } from "./deform-patch.mjs";
import { clientToLogical } from "./coordinate-space.mjs";
// Bounds include rotated corners and the ground shadow; edge overlap stays visible.
export function spriteInView(s, width, height) {
  if (
    ![s.x, s.y, s.w, s.h, s.angle ?? 0].every(Number.isFinite) ||
    s.w <= 0 ||
    s.h <= 0 ||
    (s.alpha ?? 1) <= 0
  )
    return false;
  const a = s.angle ?? 0,
    cos = Math.cos(a),
    sin = Math.sin(a),
    dy = (0.5 - (s.anchorY ?? 1)) * s.h,
    centerX = s.x - dy * sin,
    centerY = s.y + dy * cos;
  const ex = Math.abs((s.w / 2) * cos) + Math.abs((s.h / 2) * sin),
    ey = Math.abs((s.w / 2) * sin) + Math.abs((s.h / 2) * cos);
  let minX = centerX - ex,
    maxX = centerX + ex,
    minY = centerY - ey,
    maxY = centerY + ey;
  if (s.shadow) {
    const rx = s.w * 0.4,
      ry = s.w * 0.12,
      sx = Math.hypot(rx * cos, ry * sin),
      sy = Math.hypot(rx * sin, ry * cos);
    minX = Math.min(minX, s.x - sx);
    maxX = Math.max(maxX, s.x + sx);
    minY = Math.min(minY, s.y - sy);
    maxY = Math.max(maxY, s.y + sy);
  }
  return maxX >= 0 && minX <= width && maxY >= 0 && minY <= height;
}
// Shared world projection for sprites, ground, anchors and pointer inverse.
export class DepthStage {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    if (!this.ctx) throw Error("画面初始化失败，请重新打开");
    this.compat = ensureCanvasPaths(this.ctx);
    this.width = 390;
    this.height = 640;
    this.camera = { cx: 195, cy: 250, focal: 520 };
    this.sprites = [];
    this.ratio = 1;
  }
  resize() {
    const r = this.canvas.getBoundingClientRect(),
      resolution = canvasResolution(r, globalThis.devicePixelRatio || 1);
    if (!resolution) return false;
    const scale = Math.min(r.width / 390, r.height / 520);
    this.width = 390;
    this.height = r.height / scale;
    this.paddingX = (r.width / scale - 390) / 2;
    this.camera.cx = 195;
    this.camera.cy = this.height * 0.41;
    const { width: w, height: h } = resolution;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ratio = (w / r.width) * scale;
    this.ratioY = (h / r.height) * scale;
    this.offsetX = this.paddingX * this.ratio;
    return true;
  }
  local(clientX, clientY) {
    return (
      clientToLogical(
        { x: clientX, y: clientY },
        this.canvas.getBoundingClientRect(),
        {
          width: this.width,
          height: this.height,
          paddingX: this.paddingX || 0,
        },
      ) ?? { x: NaN, y: NaN }
    );
  }
  project(x, y, z = 0) {
    const s = this.camera.focal / (this.camera.focal + z);
    return { x: this.camera.cx + x * s, y: this.camera.cy - y * s, scale: s };
  }
  ground(x, z) {
    return this.project(x, -145, z);
  }
  inverseGround(px, py) {
    const s = (py - this.camera.cy) / 145;
    const z = this.camera.focal / Math.max(0.12, s) - this.camera.focal;
    return { x: (px - this.camera.cx) / Math.max(0.12, s), z };
  }
  begin() {
    const c = this.ctx;
    c.setTransform(
      this.ratio,
      0,
      0,
      this.ratioY || this.ratio,
      this.offsetX || 0,
      0,
    );
    c.globalAlpha = 1;
    c.globalCompositeOperation = "source-over";
    c.lineWidth = 1;
    c.setLineDash([]);
    c.clearRect(
      -(this.paddingX || 0),
      0,
      this.width + 2 * (this.paddingX || 0),
      this.height,
    );
    this.sprites.length = 0;
    this.metrics = {
      queued: 0,
      visible: 0,
      culled: 0,
      drawn: 0,
      polygons: 0,
      culledPolygons: 0,
    };
  }
  sprite(image, x, y, z, w, h, options = {}) {
    this.metrics ??= {
      queued: 0,
      visible: 0,
      culled: 0,
      drawn: 0,
      polygons: 0,
      culledPolygons: 0,
    };
    this.metrics.queued++;
    if (this.camera.focal + z <= 1) {
      this.metrics.culled++;
      return null;
    }
    const p = this.project(x, y, z);
    const item = {
      image,
      x: p.x,
      y: p.y,
      z,
      w: w * p.scale,
      h: h * p.scale,
      ...options,
    };
    if (
      spriteInView(
        { ...item, x: item.x + (this.paddingX || 0) },
        this.width + 2 * (this.paddingX || 0),
        this.height,
      )
    ) {
      this.sprites.push(item);
      this.metrics.visible++;
    } else this.metrics.culled++;
    return item;
  }
  queueDraw({ z, bounds, draw, alpha = 1, blur = 0 }) {
    this.metrics ??= {
      queued: 0,
      visible: 0,
      culled: 0,
      drawn: 0,
      polygons: 0,
      culledPolygons: 0,
    };
    this.metrics.queued++;
    if (
      !spriteInView(
        {
          ...bounds,
          x: bounds.x + (this.paddingX || 0),
          w: bounds.w + 2 * blur,
          h: bounds.h + 2 * blur,
          alpha,
        },
        this.width + 2 * (this.paddingX || 0),
        this.height,
      )
    ) {
      this.metrics.culled++;
      return null;
    }
    const item = { z, draw, alpha, blur };
    this.sprites.push(item);
    this.metrics.visible++;
    return item;
  }
  flush() {
    const c = this.ctx;
    for (const s of this.sprites.sort((a, b) => b.z - a.z)) {
      c.save();
      c.globalAlpha = s.alpha ?? 1;
      if (typeof c.filter === "string" && s.blur > 0)
        c.filter = "blur(" + Math.min(4, s.blur) + "px)";
      if (s.draw) s.draw(c);
      else {
        c.translate(s.x, s.y);
        c.rotate(s.angle ?? 0);
        if (s.shadow) {
          c.fillStyle = "rgba(32,35,59,.18)";
          c.beginPath();
          c.ellipse(0, 0, s.w * 0.4, s.w * 0.12, 0, 0, Math.PI * 2);
          c.fill();
        }
        s.mesh
          ? drawPatch(c, s.image, s.mesh)
          : c.drawImage(s.image, -s.w / 2, -s.h * (s.anchorY ?? 1), s.w, s.h);
      }
      c.restore();
      this.metrics.drawn++;
    }
    this.sprites.length = 0;
  }
  polygon(points, fill, stroke) {
    if (
      !points.length ||
      points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y)) ||
      Math.max(...points.map((p) => p.x)) < -3 - (this.paddingX || 0) ||
      Math.min(...points.map((p) => p.x)) >
        this.width + 3 + (this.paddingX || 0) ||
      Math.max(...points.map((p) => p.y)) < -3 ||
      Math.min(...points.map((p) => p.y)) > this.height + 3
    ) {
      if (this.metrics) this.metrics.culledPolygons++;
      return;
    }
    if (this.metrics) this.metrics.polygons++;
    const c = this.ctx;
    c.beginPath();
    points.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
    c.closePath();
    c.fillStyle = fill;
    c.fill();
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = 1;
      c.stroke();
    }
  }
  room(theme = {}) {
    const c = this.ctx,
      h = this.height;
    const bg = c.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, theme.sky ?? "#b5c7ef");
    bg.addColorStop(1, "#f4e8ed");
    c.fillStyle = bg;
    c.fillRect(-(this.paddingX || 0), 0, 390 + 2 * (this.paddingX || 0), h);
    c.fillStyle = "rgba(255,255,255,.35)";
    for (let i = 0; i < 4; i++) {
      c.beginPath();
      c.ellipse(40 + i * 110, 100 + (i % 2) * 44, 65, 16, 0, 0, Math.PI * 2);
      c.fill();
    }
    const backL = this.ground(-360, 750),
      backR = this.ground(360, 750);
    this.polygon(
      [backL, backR, { x: 520, y: h + 40 }, { x: -130, y: h + 40 }],
      theme.floor ?? "#ead8b6",
    );
    for (let z = 0; z <= 750; z += 90) {
      const a = this.ground(-360, z),
        b = this.ground(360, z);
      c.strokeStyle = "rgba(135,105,128,.18)";
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();
    }
    for (let x = -360; x <= 360; x += 90) {
      const a = this.ground(x, 750),
        b = this.ground(x, -170);
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();
    }
  }
}
