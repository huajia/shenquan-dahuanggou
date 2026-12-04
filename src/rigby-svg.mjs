import { Skeleton } from "../vendor/rigby2d-0.5.0/core/model.js";
import { Pose } from "../vendor/rigby2d-0.5.0/core/pose.js";

// Map an SVG control point to the attachment's original UV triangle once at bind time.
// The reference mesh can be irregular: the editor owns both its topology and its weights.
function triangleBinding(p, uvs, indices) {
  let best = null,
    bestScore = -Infinity;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i],
      b = indices[i + 1],
      c = indices[i + 2];
    const [x, y] = uvs[a],
      dx = uvs[b][0] - x,
      dy = uvs[b][1] - y;
    const ex = uvs[c][0] - x,
      ey = uvs[c][1] - y,
      det = dx * ey - dy * ex;
    if (Math.abs(det) < 1e-12) continue;
    const u = ((p[0] - x) * ey - (p[1] - y) * ex) / det;
    const v = (dx * (p[1] - y) - dy * (p[0] - x)) / det,
      w = 1 - u - v;
    const score = Math.min(u, v, w);
    if (score > bestScore) {
      best = [a, b, c, w, u, v];
      bestScore = score;
    }
    if (score >= -1e-8) break;
  }
  if (!best) throw Error("Rig mesh has no usable UV triangle");
  return best;
}

const midpoint = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
function pieces(points, emit, depth = 0) {
  const size = Math.max(
    ...points
      .slice(1)
      .map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1])),
  );
  if (size <= 7 || depth === 9) {
    emit(points.slice(1));
    return;
  }
  const left = [points[0]],
    right = [points.at(-1)];
  let row = points;
  while (row.length > 1) {
    row = row.slice(1).map((p, i) => midpoint(row[i], p));
    left.push(row[0]);
    right.unshift(row.at(-1));
  }
  pieces(left, emit, depth + 1);
  pieces(right, emit, depth + 1);
}

function bindLayer(layer, quad, height) {
  if (
    ![layer.width, layer.height].every((n) => Number.isFinite(n) && n > 0) ||
    !Array.isArray(layer.paths)
  )
    throw Error("Invalid SVG layer dimensions");
  const triangles = quad.triangles ?? [0, 1, 2, 0, 2, 3],
    bindings = [],
    known = new Map();
  const bind = (p) => {
    const key = p.join(",");
    if (!known.has(key)) {
      known.set(key, bindings.length);
      bindings.push(
        triangleBinding(
          [p[0] / layer.width, p[1] / layer.height],
          quad.uvs,
          triangles,
        ),
      );
    }
    return known.get(key);
  };
  const defs = layer.paths.map((shape, index) => {
    if (
      !Array.isArray(shape.commands) ||
      !["evenodd", "nonzero"].includes(shape.fillRule ?? "evenodd")
    )
      throw Error("Invalid SVG path");
    let pen, first;
    const commands = [];
    for (const [op, ...values] of shape.commands) {
      const n = { M: 2, L: 2, Q: 4, C: 6, Z: 0 }[op];
      if (n !== values.length || !values.every(Number.isFinite))
        throw Error("Invalid SVG curve command");
      const points = [];
      for (let i = 0; i < n; i += 2) points.push([values[i], values[i + 1]]);
      const add = (ps) => commands.push([op, ...ps.map(bind)]);
      if (op === "M") {
        first = points[0];
        pen = first;
        add(points);
        continue;
      }
      if (!pen) throw Error("SVG curve is missing a start point");
      if (op === "Z") {
        if (
          quad.kind === "mesh" &&
          (pen[0] !== first[0] || pen[1] !== first[1])
        )
          pieces([pen, first], (ps) => commands.push(["L", bind(ps[0])]));
        commands.push(["Z"]);
        pen = first;
        continue;
      }
      if (quad.kind === "mesh") pieces([pen, ...points], add);
      else add(points);
      pen = points.at(-1);
    }
    return {
      commands,
      fill: shape.color,
      rule: shape.fillRule ?? "evenodd",
      id: layer.slot + "-" + index,
      path: null,
    };
  });
  const xy = new Float64Array(bindings.length * 2);
  let last = null;
  function update(positions) {
    if (
      last &&
      last.length === positions.length &&
      positions.every(([x, y], i) => x === last[i][0] && y === last[i][1])
    )
      return;
    last = positions.map((p) => [...p]);
    bindings.forEach(([a, b, c, w, u, v], i) => {
      xy[2 * i] =
        w * positions[a][0] + u * positions[b][0] + v * positions[c][0];
      xy[2 * i + 1] =
        height -
        (w * positions[a][1] + u * positions[b][1] + v * positions[c][1]);
    });
    for (const def of defs) {
      const path = new Path2D();
      for (const [op, a, b, c] of def.commands) {
        if (op === "M") path.moveTo(xy[2 * a], xy[2 * a + 1]);
        else if (op === "L") path.lineTo(xy[2 * a], xy[2 * a + 1]);
        else if (op === "Q")
          path.quadraticCurveTo(
            xy[2 * a],
            xy[2 * a + 1],
            xy[2 * b],
            xy[2 * b + 1],
          );
        else if (op === "C")
          path.bezierCurveTo(
            xy[2 * a],
            xy[2 * a + 1],
            xy[2 * b],
            xy[2 * b + 1],
            xy[2 * c],
            xy[2 * c + 1],
          );
        else path.closePath();
      }
      def.path = path;
    }
  }
  return { defs, update, image: quad.image };
}

// A persistent instance per independently posed character; no timers or raster attachments.
export function bindRigbySprite(snapshot, vectorArt) {
  const skeleton = Skeleton.fromObject(snapshot);
  const error = skeleton.validate();
  if (error) throw Error(error);
  if (
    !Array.isArray(vectorArt.layers) ||
    ![vectorArt.width, vectorArt.height].every(
      (n) => Number.isFinite(n) && n > 0,
    ) ||
    vectorArt.anchor?.length !== 2 ||
    !vectorArt.anchor.every(Number.isFinite)
  )
    throw Error("矢量素材尺寸或落脚点无效");
  const pose = new Pose(skeleton);
  const layerByName = new Map(
    vectorArt.layers.map((layer) => [layer.slot, layer]),
  );
  if (layerByName.size !== vectorArt.layers.length)
    throw Error("矢量部件名称重复");
  const slots = new Map();
  for (const quad of pose.quads(skeleton)) {
    const name = skeleton.slots[quad.slot].name,
      layer = layerByName.get(name);
    if (!layer || quad.image !== name)
      throw Error("缺少与插槽匹配的 SVG 图层：" + name);
    slots.set(quad.slot, bindLayer(layer, quad, vectorArt.height));
    if (
      skeleton.slots[quad.slot].attachments.some(
        (a) =>
          a.type === "clipping" ||
          ((a.type === "mesh" ||
            a.type === "region" ||
            a.type === "linkedmesh") &&
            a !== quad.attachment),
      )
    )
      throw Error("一个插槽须对应一份固定的矢量外观：" + name);
  }
  if (slots.size !== layerByName.size) throw Error("工程与 SVG 图层数量不匹配");
  const art = { anchor: [...vectorArt.anchor], parts: [] };
  function sample(clip, time) {
    if (!Number.isFinite(time)) throw Error("Invalid pose time");
    pose.reset(skeleton);
    if (clip !== null) {
      const anim = skeleton.animation(clip);
      if (!anim) throw Error("未知动作：" + clip);
      pose.apply(skeleton, anim, Math.max(0, Math.min(time, anim.duration)), 1);
    }
    pose.updateWorld(skeleton);
    const ordered = [];
    for (const quad of pose.quads(skeleton)) {
      const layer = slots.get(quad.slot);
      if (!layer || layer.image !== quad.image)
        throw Error("此附件没有绑定矢量外观：" + quad.image);
      layer.update(quad.positions);
      for (const shape of layer.defs) ordered.push(shape);
    }
    art.parts = ordered;
  }
  function bones() {
    return skeleton.bones.map((bone, i) => {
      const toArt = ([x, y]) => [x, vectorArt.height - y],
        m = pose.world[i];
      return {
        name: bone.name,
        start: toArt(m.apply([0, 0])),
        tip: toArt(m.apply([bone.length, 0])),
      };
    });
  }
  sample(null, 0);
  return {
    art,
    sample,
    bones,
    clips: skeleton.animations.map((a) => ({
      name: a.name,
      duration: a.duration,
    })),
  };
}

export const rigbySvgPlugin = {
  id: "rigby-svg",
  apiVersion: 1,
  provides: ["rigby-svg"],
  install() {},
  register(registry) {
    registry.provide(this.id, "rigby-svg", { bindRigbySprite });
  },
};
