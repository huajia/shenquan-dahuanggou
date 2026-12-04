// Smooth visual elevation over the editable habitat levels. Only recomputed
// after terrain edits; animal grounding and the surface use this same field.
const cache = new WeakMap();
export function elevationGrid(model) {
  const old = cache.get(model);
  if (old?.edits === model.edits) return old.grid;
  const side = Math.sqrt(model.cells.length),
    stride = side + 1,
    grid = new Float32Array(stride * stride);
  for (let z = 0; z <= side; z++)
    for (let x = 0; x <= side; x++) {
      let sum = 0,
        count = 0,
        water = false;
      for (const dz of [-1, 0])
        for (const dx of [-1, 0]) {
          const xx = x + dx,
            zz = z + dz;
          if (xx < 0 || zz < 0 || xx >= side || zz >= side) continue;
          const i = zz * side + xx;
          water ||= model.cells[i] === 0 || model.cells[i] === 4;
          sum += Math.max(1, model.heights[i]);
          count++;
        }
      const h = water ? 1 : Math.max(1, sum / Math.max(1, count));
      const jitter =
        h > 1 ? Math.sin(x * 7.1 + z * 3.3 + model.seed) * 0.055 : 0;
      grid[z * stride + x] = h * 0.8 + jitter;
    }
  cache.set(model, { edits: model.edits, grid });
  return grid;
}
export function surfaceHeight(model, x, z) {
  const side = Math.sqrt(model.cells.length),
    ix = Math.max(0, Math.min(side - 1, Math.floor(x))),
    iz = Math.max(0, Math.min(side - 1, Math.floor(z)));
  if (model.cells[iz * side + ix] === 0 || model.cells[iz * side + ix] === 4)
    return 0.4;
  return landSurfaceHeight(model, x, z);
}
// Terrain edge vertices may wander a few centimetres across a water cell;
// their land lip must still use the continuous height field, not the waterline.
export function landSurfaceHeight(model, x, z) {
  const side = Math.sqrt(model.cells.length),
    xx = Math.max(0, Math.min(side - 0.001, x)),
    zz = Math.max(0, Math.min(side - 0.001, z)),
    ix = Math.floor(xx),
    iz = Math.floor(zz);
  const g = elevationGrid(model),
    s = side + 1,
    tx = xx - ix,
    tz = zz - iz,
    a = g[iz * s + ix],
    b = g[iz * s + ix + 1],
    c = g[(iz + 1) * s + ix],
    d = g[(iz + 1) * s + ix + 1];
  // Match the two actual surface triangles, rather than a bilinear saddle.
  return tz >= tx
    ? a + (c - a) * tz + (d - c) * tx
    : a + (b - a) * tx + (d - b) * tz;
}
