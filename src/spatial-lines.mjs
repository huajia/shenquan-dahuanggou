const NEAR_DEPTH = 20;
const numericArray = (values) =>
  Array.isArray(values) ||
  (ArrayBuffer.isView(values) && typeof values.length === "number");

// Vertex components are x, height, z. Exact Number values and edge order survive preparation.
export function prepareLineMesh({ vertices, edges } = {}) {
  if (!numericArray(vertices) || vertices.length % 3 || !vertices.length) {
    throw Error("Expected finite 3D vertex triples");
  }
  for (const value of vertices)
    if (!Number.isFinite(value))
      throw Error("Expected finite 3D vertex triples");
  const vertexCount = vertices.length / 3;
  if (!numericArray(edges) || edges.length % 2)
    throw Error("Expected edge index pairs");
  let max = 0;
  for (const index of edges) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= vertexCount)
      throw Error("Edge index outside mesh");
    max = Math.max(max, index);
  }
  const Index = max <= 65535 ? Uint16Array : Uint32Array;
  return { vertices: Float64Array.from(vertices), edges: Index.from(edges) };
}

// Bounded to the active room/mesh. Keep the Path2D across timeline changes.
export function createLineProjection(
  mesh,
  { createPath = () => new Path2D(), faintEdges = 0, bend = 0 } = {},
) {
  let previous, path, faint;
  return {
    path(camera, { faintOnly = false } = {}) {
      const view = [
        camera.cx,
        camera.cy,
        camera.yaw,
        camera.elevation,
        camera.distance,
        camera.focal,
      ];
      if (previous && view.every((value, index) => value === previous[index]))
        return faintOnly ? faint : path;
      const { vertices, edges } = mesh,
        points = new Array(vertices.length / 3);
      for (let i = 0; i < points.length; i++)
        points[i] = camera.project(
          vertices[i * 3],
          vertices[i * 3 + 1],
          vertices[i * 3 + 2],
        );
      const next = createPath(),
        grid = faintEdges > 0 ? createPath() : null;
      for (let i = 0; i < edges.length; i += 2) {
        let a = points[edges[i]],
          b = points[edges[i + 1]];
        if (!a.visible && !b.visible) continue;
        if (!a.visible || !b.visible) {
          const from = edges[i] * 3,
            to = edges[i + 1] * 3,
            ratio = (NEAR_DEPTH - a.depth) / (b.depth - a.depth);
          const clipped = camera.project(
            vertices[from] + (vertices[to] - vertices[from]) * ratio,
            vertices[from + 1] +
              (vertices[to + 1] - vertices[from + 1]) * ratio,
            vertices[from + 2] +
              (vertices[to + 2] - vertices[from + 2]) * ratio,
          );
          if (!a.visible) a = clipped;
          else b = clipped;
        }
        const layer = i / 2 < faintEdges ? grid : next;
        layer.moveTo(a.x, a.y);
        const dx = b.x - a.x,
          dy = b.y - a.y,
          length = Math.hypot(dx, dy);
        if (layer === next && bend > 0 && length > 7) {
          const offset = (i % 4 ? 1 : -1) * Math.min(bend, length * 0.026);
          layer.quadraticCurveTo(
            (a.x + b.x) / 2 - (dy / length) * offset,
            (a.y + b.y) / 2 + (dx / length) * offset,
            b.x,
            b.y,
          );
        } else layer.lineTo(b.x, b.y);
      }
      previous = view;
      path = next;
      faint = grid;
      return faintOnly ? faint : path;
    },
  };
}
