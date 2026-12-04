import { textureTriangle } from "./height-terrain.mjs";
export function patchMesh({
  width,
  height,
  columns = 2,
  rows = 4,
  deform = (x, y) => ({ x, y }),
}) {
  const vertices = [],
    uv = [],
    triangles = [];
  for (let row = 0; row <= rows; row++)
    for (let col = 0; col <= columns; col++) {
      const u = col / columns,
        v = row / rows;
      vertices.push(deform((u - 0.5) * width, (v - 1) * height, u, v));
      uv.push({ x: u, y: v });
    }
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < columns; col++) {
      const a = row * (columns + 1) + col,
        b = a + 1,
        c = a + columns + 2,
        d = a + columns + 1;
      triangles.push([a, b, c], [a, c, d]);
    }
  return { vertices, uv, triangles };
}
export function interpolatePatch(a, b, amount) {
  if (
    a.vertices.length !== b.vertices.length ||
    a.triangles.length !== b.triangles.length ||
    a.triangles.some((t, i) => t.some((v, j) => v !== b.triangles[i][j])) ||
    a.uv.some((p, i) => p.x !== b.uv[i]?.x || p.y !== b.uv[i]?.y)
  )
    throw Error("Patch topology differs");
  const t = Math.max(0, Math.min(1, amount)),
    smooth = t * t * (3 - 2 * t);
  return {
    ...a,
    vertices: a.vertices.map((p, i) => ({
      x: p.x + (b.vertices[i].x - p.x) * smooth,
      y: p.y + (b.vertices[i].y - p.y) * smooth,
    })),
  };
}
export function drawPatch(c, image, mesh) {
  const w = image.naturalWidth || image.width,
    h = image.naturalHeight || image.height;
  if (!w || !h) return;
  for (const ids of mesh.triangles)
    textureTriangle(
      c,
      image,
      ids.map((i) => mesh.vertices[i]),
      ids.map((i) => ({ x: mesh.uv[i].x * w, y: mesh.uv[i].y * h })),
    );
}
