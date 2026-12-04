import { autoRig } from "../../vendor/rigby2d-0.5.0/core/autorig.js";
import {
  Skeleton,
  makeSlot,
  makeAttachment,
} from "../../vendor/rigby2d-0.5.0/core/model.js";
import { transform } from "../../vendor/rigby2d-0.5.0/core/math.js";
import {
  Animation,
  emptyBoneTimeline,
  makeKey,
} from "../../vendor/rigby2d-0.5.0/core/animation.js";
import { zip } from "../../vendor/rigby2d-0.5.0/editor/zip.js";

const encoder = new TextEncoder();
const encode = (obj) => encoder.encode(JSON.stringify(obj));
const operations = {
  M: "moveTo",
  L: "lineTo",
  Q: "quadraticCurveTo",
  C: "bezierCurveTo",
  Z: "closePath",
};

// Alpha silhouettes are used only to place bones and to embed the editor's textures.
// In the engine the original curves drive drawing and picking.
async function measureLayer(layer, scale) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(layer.width * scale));
  c.height = Math.max(1, Math.round(layer.height * scale));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.scale(c.width / layer.width, c.height / layer.height);
  for (const { color, fillRule, commands } of layer.paths) {
    if (!CSS.supports("color", color)) throw Error("无法识别填色 " + color);
    const path = new Path2D();
    for (const [op, ...coords] of commands) path[operations[op]](...coords);
    ctx.fillStyle = color;
    ctx.fill(path, fillRule);
  }
  const pixels = ctx.getImageData(0, 0, c.width, c.height).data,
    data = new Uint8Array(c.width * c.height);
  for (let i = 0; i < data.length; i++) data[i] = pixels[i * 4 + 3];
  const png = await new Promise((resolve) => c.toBlob(resolve, "image/png"));
  if (!png) throw Error("无法导出部件贴图");
  return {
    alpha: { width: c.width, height: c.height, data },
    bytes: new Uint8Array(await png.arrayBuffer()),
  };
}

export async function autoRigSvg(file) {
  const response = await fetch("/rig-vectors", {
    method: "POST",
    headers: { "Content-Type": "image/svg+xml" },
    body: file,
  });
  if (!response.ok) throw Error(await response.text());
  const vectors = await response.json(),
    doc = new Skeleton(),
    masks = new Map(),
    entries = [];
  doc.name = file.name.replace(/\.svg$/i, "");
  doc.settings = {
    fps: 30,
    width: Math.round(vectors.width),
    height: Math.round(vectors.height),
    background: null,
    frame: null,
  };
  doc.settingsInFile = true;
  const scale = Math.min(1, 640 / Math.max(vectors.width, vectors.height));
  for (const layer of vectors.layers) {
    const { alpha, bytes } = await measureLayer(layer, scale);
    if (!alpha.data.some((value) => value >= 64))
      throw Error("部件没有可见像素 " + layer.slot);
    masks.set(layer.slot, alpha);
    const a = makeAttachment(
      layer.slot,
      layer.slot,
      transform(vectors.width / 2, vectors.height / 2),
      layer.width,
      layer.height,
    );
    doc.slots.push(makeSlot(layer.slot, 0, a));
    doc.images.push({
      name: layer.slot,
      path: layer.slot,
      width: alpha.width,
      height: alpha.height,
    });
    entries.push({ path: "images/" + layer.slot + ".png", bytes });
  }
  const report = autoRig(doc, (name) => masks.get(name));
  // A deliberately small inspection clip lets an artist see the weights before animating.
  const part = ["tail", "wing", "ear", "arm", "leg", "head", "torso"]
    .map((role) => report.parts.find((p) => p.role === role))
    .find(Boolean);
  if (part) {
    const anim = new Animation("试摆 · " + part.name, 2.8);
    (part.bones ?? [part.bone]).forEach((name, i) => {
      const track = emptyBoneTimeline(
        doc.bones.findIndex((b) => b.name === name),
      );
      for (let k = 0; k <= 16; k++)
        track.rotate.push(
          makeKey(
            (2.8 * k) / 16,
            12 * Math.sin((2 * Math.PI * k) / 16 - i * 0.42),
          ),
        );
      anim.bones.push(track);
    });
    doc.animations.push(anim);
  }
  const snapshot = doc.toObject();
  entries.push(
    { path: "project.json", bytes: encode(snapshot) },
    { path: "vector-art.json", bytes: encode(vectors) },
    { path: "artwork.svg", bytes: new Uint8Array(await file.arrayBuffer()) },
  );
  return { snapshot, vectors, report, bytes: zip(entries) };
}
