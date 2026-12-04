import { landSurfaceHeight } from "./topography.mjs";

// Deform the original continuous, rounded shoreline/rock/path geometry.
// Splitting top triangles on the height field's diagonals makes their actual
// barycentric height agree with the foot and brush sampler, including saddles.
export function deformNaturalSurface(model, mesh) {
  const out = {
    position: [],
    normal: [],
    color: [],
    pattern: [],
    inkId: [],
    edge: [],
    sway: [],
  };
  const mix = (a, b, t) => ({
    p: a.p.map((v, i) => v + (b.p[i] - v) * t),
    n: a.n.map((v, i) => v + (b.n[i] - v) * t),
    c: a.c.map((v, i) => v + (b.c[i] - v) * t),
    e: a.e + (b.e - a.e) * t,
    s: a.s + (b.s - a.s) * t,
  });
  function clip(poly, distance) {
    const result = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i],
        b = poly[(i + 1) % poly.length],
        da = distance(a.p),
        db = distance(b.p);
      if (da >= -1e-8) result.push(a);
      if ((da > 1e-8 && db < -1e-8) || (da < -1e-8 && db > 1e-8))
        result.push(mix(a, b, da / (da - db)));
    }
    return result;
  }
  function emit(poly, pattern, ink) {
    if (poly.length < 3) return;
    const warp = (v) => {
      const [x, y, z] = v.p,
        w = y <= 0.401 ? 0 : Math.max(0, Math.min(1, (y - 0.4) / 0.4)),
        height = landSurfaceHeight(model, x, z) - 0.8;
      const p = [x, y + w * height, z];
      let n = v.n;
      if (w > 0 && n[1] > 0.1) {
        const d = 0.12,
          dx =
            (landSurfaceHeight(model, x + d, z) -
              landSurfaceHeight(model, x - d, z)) /
            (d * 2),
          dz =
            (landSurfaceHeight(model, x, z + d) -
              landSurfaceHeight(model, x, z - d)) /
            (d * 2);
        n = [n[0] - n[1] * dx * w, n[1], n[2] - n[1] * dz * w];
        const length = Math.hypot(...n) || 1;
        n = n.map((v) => v / length);
      }
      return { p, n, c: v.c, e: v.e, s: v.s };
    };
    for (let i = 1; i + 1 < poly.length; i++) {
      const tri = [poly[0], poly[i], poly[i + 1]],
        a = tri[0].p,
        b = tri[1].p,
        c = tri[2].p;
      const cross = [
        (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
        (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
        (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
      ];
      if (Math.hypot(...cross) < 1e-9) continue;
      for (const v of tri.map(warp)) {
        out.position.push(...v.p);
        out.normal.push(...v.n);
        out.color.push(...v.c.map(Math.round));
        out.pattern.push(pattern);
        out.inkId.push(ink);
        out.edge.push(v.e);
        out.sway.push(v.s);
      }
    }
  }
  for (let i = 0; i < mesh.pattern.length; i += 3) {
    const tri = [0, 1, 2].map((k) => {
      const n = i + k;
      return {
        p: Array.from(mesh.position.subarray(n * 3, n * 3 + 3)),
        n: Array.from(mesh.normal.subarray(n * 3, n * 3 + 3)),
        c: Array.from(mesh.color.subarray(n * 3, n * 3 + 3)),
        e: mesh.edge[n],
        s: mesh.sway[n],
      };
    });
    const raised = tri.some(
        (v) => landSurfaceHeight(model, v.p[0], v.p[2]) > 0.801,
      ),
      top = tri.every((v) => v.p[1] >= 0.79 && v.n[1] > 0.4);
    if (!raised || !top) {
      emit(tri, mesh.pattern[i], mesh.inkId[i]);
      continue;
    }
    const xs = tri.map((v) => v.p[0]),
      zs = tri.map((v) => v.p[2]);
    for (
      let z = Math.floor(Math.min(...zs));
      z <= Math.floor(Math.max(...zs));
      z++
    )
      for (
        let x = Math.floor(Math.min(...xs));
        x <= Math.floor(Math.max(...xs));
        x++
      ) {
        let poly = clip(tri, (p) => p[0] - x);
        poly = clip(poly, (p) => x + 1 - p[0]);
        poly = clip(poly, (p) => p[2] - z);
        poly = clip(poly, (p) => z + 1 - p[2]);
        if (poly.length < 3) continue;
        const diagonal = (p) => p[2] - z - (p[0] - x);
        if (
          poly.every((v) => diagonal(v.p) >= -1e-8) ||
          poly.every((v) => diagonal(v.p) <= 1e-8)
        )
          emit(poly, mesh.pattern[i], mesh.inkId[i]);
        else {
          emit(clip(poly, diagonal), mesh.pattern[i], mesh.inkId[i]);
          emit(
            clip(poly, (p) => -diagonal(p)),
            mesh.pattern[i],
            mesh.inkId[i],
          );
        }
      }
  }
  return Object.fromEntries(
    Object.keys(out).map((k) => [k, new mesh[k].constructor(out[k])]),
  );
}
export function naturalSurfaceHash(chunk, model, initial = 17) {
  const side = Math.sqrt(model.cells.length);
  let h = initial;
  // Land height at a vertex averages its four neighbouring cells; normals read
  // a further .12 units away. Include that two-cell border across chunk seams.
  for (
    let z = Math.max(0, chunk.z0 - 2);
    z <= Math.min(side - 1, chunk.z1 + 2);
    z++
  )
    for (
      let x = Math.max(0, chunk.x0 - 2);
      x <= Math.min(side - 1, chunk.x1 + 2);
      x++
    ) {
      const i = z * side + x;
      h = Math.imul(h ^ model.heights[i] ^ (model.cells[i] << 4), 16777619);
    }
  return h >>> 0;
}
