const EPSILON = 1e-8;
const cornersMasks = [0, 1, 3, 2, 4, 5, 7, 6];
const faces = [
  { axis: 0, side: 0, ids: [0, 3, 7, 4] },
  { axis: 0, side: 1, ids: [1, 2, 6, 5] },
  { axis: 1, side: 0, ids: [0, 1, 5, 4] },
  { axis: 1, side: 1, ids: [3, 2, 6, 7] },
  { axis: 2, side: 0, ids: [0, 1, 2, 3] },
  { axis: 2, side: 1, ids: [4, 5, 6, 7] },
];
const edges = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
  [4, 5],
  [5, 6],
  [6, 7],
  [7, 4],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a, b) => a.map((x, i) => x - b[i]);
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const lerp = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);

export function perspectiveEye(
  { yaw, elevation, distance },
  target = [0, 0, 0],
) {
  const span = distance * Math.cos(elevation);
  return [
    target[0] - span * Math.sin(yaw),
    target[1] + distance * Math.sin(elevation),
    target[2] - span * Math.cos(yaw),
  ];
}

export function prepareOpaqueBox({ min, max, ...style }) {
  if (
    ![min, max].every(
      (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite),
    ) ||
    min.some((x, i) => x >= max[i])
  ) {
    throw Error("Expected three non-empty box axes");
  }
  const bounds = [min.slice(), max.slice()];
  const vertices = cornersMasks.map((mask) =>
    min.map((v, i) => (mask & (1 << i) ? max[i] : v)),
  );
  return { ...style, bounds, vertices };
}

function facesAt(box, eye) {
  return faces.filter(({ axis, side }) =>
    side === 0
      ? eye[axis] < box.bounds[0][axis]
      : eye[axis] > box.bounds[1][axis],
  );
}

// The shadow region is bounded by the box's camera-facing planes and
// the planes joining the camera to its silhouette edges.
export function createBoxSight(boxes, eye) {
  const volumes = boxes.map((box) => {
    const planes = facesAt(box, eye).map(({ axis, side }) => {
      const normal = [0, 0, 0];
      normal[axis] = side === 0 ? 1 : -1;
      return { normal, offset: normal[axis] * box.bounds[side][axis] };
    });
    const relative = box.vertices.map((v) => minus(v, eye));
    for (const [a, b] of edges) {
      const raw = cross(relative[a], relative[b]),
        length = Math.hypot(...raw);
      if (length <= EPSILON) continue;
      let normal = raw.map((v) => v / length);
      const distances = relative.map((v) => dot(normal, v));
      if (
        distances.some((d) => d > EPSILON) &&
        distances.some((d) => d < -EPSILON)
      )
        continue;
      if (distances.some((d) => d < -EPSILON)) normal = normal.map((v) => -v);
      planes.push({ normal, offset: dot(normal, eye) });
    }
    return planes;
  });
  function contains(planes, point) {
    return planes.every(
      ({ normal, offset }) => dot(normal, point) >= offset - EPSILON,
    );
  }
  function interval(planes, from, to) {
    let left = 0,
      right = 1;
    for (const { normal, offset } of planes) {
      const a = dot(normal, from) - offset + EPSILON,
        b = dot(normal, to) - offset + EPSILON;
      if (a < 0 && b < 0) return null;
      if (a < 0) left = Math.max(left, a / (a - b));
      if (b < 0) right = Math.min(right, a / (a - b));
      if (left >= right) return null;
    }
    return [left, right];
  }
  return {
    point(point) {
      return !volumes.some((planes) => contains(planes, point));
    },
    segments(from, to) {
      let open = [[0, 1]];
      for (const planes of volumes) {
        const blocked = interval(planes, from, to);
        if (!blocked) continue;
        const [left, right] = blocked,
          next = [];
        for (const [a, b] of open) {
          if (b <= left || a >= right) {
            next.push([a, b]);
            continue;
          }
          if (a < left) next.push([a, left]);
          if (b > right) next.push([right, b]);
        }
        open = next;
        if (!open.length) break;
      }
      return open.map(([a, b]) => ({
        from: a ? lerp(from, to, a) : from,
        to: b === 1 ? to : lerp(from, to, b),
        tip: b === 1,
      }));
    },
  };
}

// Surface normals select forward faces. One adjacent forward face marks
// the silhouette; two mark the join between visible faces.
export function projectOpaqueBoxes(boxes, eye, project) {
  const surfaces = [];
  for (const box of boxes) {
    const projected = box.vertices.map((p) => project(...p)),
      visible = facesAt(box, eye);
    const counts = new Map();
    const key = (a, b) => Math.min(a, b) * 8 + Math.max(a, b);
    for (const { ids } of visible)
      for (let i = 0; i < 4; i++) {
        const edge = key(ids[i], ids[(i + 1) % 4]);
        counts.set(edge, (counts.get(edge) ?? 0) + 1);
      }
    const paintedEdges = new Set();
    for (const { ids, axis } of visible) {
      const points = ids.map((i) => projected[i]);
      if (points.some((p) => !p.visible)) continue;
      const outline = ids.map((a, i) => {
        const edge = key(a, ids[(i + 1) % 4]);
        if (paintedEdges.has(edge)) return 0;
        paintedEdges.add(edge);
        return counts.get(edge) === 1 ? 2 : 1;
      });
      surfaces.push({
        points,
        outline,
        axis,
        style: box.style,
        depth: points.reduce((sum, p) => sum + p.depth, 0) / 4,
      });
    }
  }
  return surfaces.sort((a, b) => b.depth - a.depth);
}
