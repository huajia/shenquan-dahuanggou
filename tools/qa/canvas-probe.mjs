// Inject before startup in the QA browser only. Measures actual text geometry;
// it does not claim arbitrary raster art, complex clipping or pixel contrast.
export function instrumentCanvasText() {
  const contexts = new WeakMap(),
    canvases = new Set(),
    max = 400;
  const state = (ctx) => {
    let s = contexts.get(ctx);
    if (!s) {
      s = {
        records: [],
        truncated: false,
        stack: [],
        clip: null,
        path: [],
        complex: false,
      };
      contexts.set(ctx, s);
      canvases.add(ctx.canvas);
    }
    return s;
  };
  const box = (ctx, x, y, w, h) => {
    const m = ctx.getTransform(),
      points = [
        [x, y],
        [x + w, y],
        [x, y + h],
        [x + w, y + h],
      ].map(([a, b]) => ({
        x: m.a * a + m.c * b + m.e,
        y: m.b * a + m.d * b + m.f,
      })),
      xs = points.map((p) => p.x),
      ys = points.map((p) => p.y);
    return {
      left: Math.min(...xs),
      right: Math.max(...xs),
      top: Math.min(...ys),
      bottom: Math.max(...ys),
    };
  };
  const original = {};
  for (const name of [
    "fillText",
    "strokeText",
    "clearRect",
    "save",
    "restore",
    "beginPath",
    "rect",
    "clip",
    "arc",
    "lineTo",
    "quadraticCurveTo",
    "bezierCurveTo",
    "roundRect",
  ])
    if (typeof CanvasRenderingContext2D.prototype[name] === "function") {
      original[name] = CanvasRenderingContext2D.prototype[name];
      CanvasRenderingContext2D.prototype[name] = function (...args) {
        // Offscreen artwork may contain many labels; only the presentation canvas is
        // inspected here. Its images still require semantic/art review separately.
        if (this.canvas.isConnected) {
          const s = state(this);
          if (name === "clearRect" && args[0] === 0 && args[1] === 0) {
            s.records = [];
            s.truncated = false;
          }
          if (name === "save") s.stack.push({ clip: s.clip });
          if (name === "restore" && s.stack.length) s.clip = s.stack.pop().clip;
          if (name === "beginPath") {
            s.path = [];
            s.complex = false;
          }
          if (name === "rect") s.path.push(box(this, ...args));
          if (
            [
              "arc",
              "lineTo",
              "quadraticCurveTo",
              "bezierCurveTo",
              "roundRect",
            ].includes(name)
          )
            s.complex = true;
          if (name === "clip") {
            if (!s.complex && s.path.length === 1) {
              const a = s.path[0],
                b = s.clip;
              s.clip = b
                ? {
                    left: Math.max(a.left, b.left),
                    right: Math.min(a.right, b.right),
                    top: Math.max(a.top, b.top),
                    bottom: Math.min(a.bottom, b.bottom),
                  }
                : a;
            } else s.clip = { unknown: true };
          }
          if (name === "fillText" || name === "strokeText") {
            if (s.records.length < max) {
              const [text, x, y, maxWidth] = args,
                m = this.measureText(String(text)),
                scale =
                  Number.isFinite(maxWidth) &&
                  maxWidth > 0 &&
                  m.width > maxWidth
                    ? maxWidth / m.width
                    : 1,
                left = (m.actualBoundingBoxLeft ?? 0) * scale,
                right = (m.actualBoundingBoxRight ?? m.width) * scale,
                ascent = m.actualBoundingBoxAscent ?? parseFloat(this.font),
                descent = m.actualBoundingBoxDescent ?? 0;
              s.records.push({
                text: String(text).slice(0, 180),
                rect: box(
                  this,
                  x - left,
                  y - ascent,
                  left + right,
                  ascent + descent,
                ),
                clip: s.clip,
                font: this.font,
                fill:
                  typeof this.fillStyle === "string"
                    ? this.fillStyle
                    : "non-solid",
                alpha: this.globalAlpha,
                method: name,
              });
            } else s.truncated = true;
          }
        }
        return original[name].apply(this, args);
      };
    }
  Object.defineProperty(window, "__qaReadCanvasText", {
    value: () =>
      [...canvases]
        .filter((c) => c.isConnected)
        .map((c) => {
          const s = contexts.get(c.getContext("2d"));
          return {
            target: c.id ? "#" + c.id : "canvas",
            width: c.width,
            height: c.height,
            truncated: s.truncated,
            records: s.records,
            scope:
              "Visible canvas text only. Offscreen labels, complex clips, text in images and actual raster contrast remain unverified.",
          };
        }),
    configurable: true,
  });
}
export function inspectCanvasText(surfaces) {
  const findings = [],
    manual = [];
  for (const surface of surfaces)
    for (const text of surface.records) {
      const r = text.rect,
        c = text.clip?.unknown
          ? null
          : (text.clip ?? {
              left: 0,
              top: 0,
              right: surface.width,
              bottom: surface.height,
            }),
        evidence = { target: surface.target, ...text };
      if (
        c &&
        (r.left < c.left - 2 ||
          r.top < c.top - 2 ||
          r.right > c.right + 2 ||
          r.bottom > c.bottom + 2)
      )
        findings.push({
          code: "CANVAS_TEXT_CLIP",
          severity: "review",
          detail:
            "Painted text exceeds a known canvas/rectangular clip; verify whether intentional animation",
          evidence,
        });
      if (text.clip?.unknown)
        manual.push({
          target: surface.target,
          text: text.text,
          reason: "Complex clip cannot be proved by the rectangular probe",
        });
    }
  return { findings, manual: manual.slice(0, 50), surfaces };
}
