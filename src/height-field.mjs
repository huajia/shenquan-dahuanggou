import { meadowSun } from "./environment-light.mjs";
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// Sampling and rendering share the same diagonal and triangles. No bilinear
// sampling over a differently triangulated picture, which would float actors.
export class HeightField {
  constructor({ heights, x = -140, z = -100, cellX = 28, cellZ = 25 } = {}) {
    if (
      !Array.isArray(heights) ||
      heights.length < 2 ||
      heights[0]?.length < 2 ||
      heights.some(
        (row) =>
          row.length !== heights[0].length ||
          row.some((h) => !Number.isFinite(h)),
      ) ||
      ![x, z, cellX, cellZ].every(Number.isFinite) ||
      cellX <= 0 ||
      cellZ <= 0
    )
      throw Error("Invalid height field");
    Object.assign(this, {
      x,
      z,
      cellX,
      cellZ,
      heights: heights.map((row) => [...row]),
    });
    this.rows = heights.length - 1;
    this.cols = heights[0].length - 1;
    this.width = this.cols * cellX;
    this.depth = this.rows * cellZ;
  }
  contains(x, z, margin = 0) {
    return (
      x >= this.x + margin &&
      x <= this.x + this.width - margin &&
      z >= this.z + margin &&
      z <= this.z + this.depth - margin
    );
  }
  heightAt(x, z) {
    return this.#surface(x, z, false);
  }
  sample(x, z) {
    return this.#surface(x, z, true);
  }
  #surface(x, z, details) {
    const gx = clamp((x - this.x) / this.cellX, 0, this.cols),
      gz = clamp((z - this.z) / this.cellZ, 0, this.rows);
    const col = Math.min(this.cols - 1, Math.floor(gx)),
      row = Math.min(this.rows - 1, Math.floor(gz));
    const u = gx - col,
      v = gz - row,
      near = this.heights[row],
      far = this.heights[row + 1];
    const a = near[col],
      b = near[col + 1],
      c = far[col],
      d = far[col + 1];
    const first = v <= u;
    const slopeX = first ? b - a : d - c,
      slopeZ = first ? d - b : c - a;
    const height = a + slopeX * u + slopeZ * v;
    if (!details) return height;
    const dx = slopeX / this.cellX,
      dz = slopeZ / this.cellZ,
      length = Math.hypot(dx, 1, dz);
    return {
      height,
      dx,
      dz,
      normal: { x: -dx / length, y: 1 / length, z: -dz / length },
      inside: this.contains(x, z),
    };
  }
  landing(x, z) {
    return { x, y: this.sample(x, z).height, z };
  }
  cell(row, col) {
    const x = this.x + col * this.cellX,
      z = this.z + row * this.cellZ;
    return [
      [x, this.heights[row][col], z],
      [x + this.cellX, this.heights[row][col + 1], z],
      [x + this.cellX, this.heights[row + 1][col + 1], z + this.cellZ],
      [x, this.heights[row + 1][col], z + this.cellZ],
    ];
  }
  submit(stage, camera, { base = -30, drawSurface = null } = {}) {
    let cells = 0;
    const eye = {
        x: -camera.distance * Math.cos(camera.elevation) * Math.sin(camera.yaw),
        z: -camera.distance * Math.cos(camera.elevation) * Math.cos(camera.yaw),
      },
      face = (points, fill, stroke = null) =>
        stage.polygon(points, fill, stroke);
    for (let row = 0; row < this.rows; row++)
      for (let col = 0; col < this.cols; col++) {
        const world = this.cell(row, col),
          points = world.map((p) => camera.project(...p)),
          all = [...points];
        const edges = [];
        for (const [boundary, a, b, nx, nz] of [
          [row === 0, 0, 1, 0, -1],
          [col === this.cols - 1, 1, 2, 1, 0],
          [row === this.rows - 1, 2, 3, 0, 1],
          [col === 0, 3, 0, -1, 0],
        ])
          if (
            boundary &&
            nx * (eye.x - (world[a][0] + world[b][0]) / 2) +
              nz * (eye.z - (world[a][2] + world[b][2]) / 2) >
              0
          ) {
            const bottom = [b, a].map((i) =>
              camera.project(world[i][0], base, world[i][2]),
            );
            edges.push([points[a], points[b], ...bottom]);
            all.push(...bottom);
          }
        const left = Math.min(...all.map((p) => p.x)),
          right = Math.max(...all.map((p) => p.x)),
          top = Math.min(...all.map((p) => p.y)),
          bottom = Math.max(...all.map((p) => p.y)),
          bounds = {
            x: (left + right) / 2,
            y: bottom,
            w: right - left,
            h: bottom - top,
          };
        const colors = [
          [0.7, 0.3],
          [0.3, 0.7],
        ].map(([u, v]) => {
          const normal = this.sample(
              world[0][0] + this.cellX * u,
              world[0][2] + this.cellZ * v,
            ).normal,
            light = meadowSun.shade("#cfdbb4", normal);
          return light;
        });
        const item = stage.queueDraw({
          z: points.reduce((v, p) => v + p.depth, 0) / 4,
          bounds,
          draw: () => {
            for (const edge of edges) face(edge, "#bc9b8c", "#a98483");
            for (const [i, ids] of [
              [0, [0, 1, 2]],
              [1, [0, 2, 3]],
            ])
              face(
                ids.map((i) => points[i]),
                colors[i],
              );
            if (drawSurface) {
              const c = stage.ctx;
              c.save();
              c.beginPath();
              points.forEach((p, i) =>
                i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y),
              );
              c.closePath();
              c.clip();
              drawSurface({
                row,
                col,
                x: world[0][0],
                z: world[0][2],
                width: this.cellX,
                depth: this.cellZ,
              });
              c.restore();
            }
            face(points, "#ffffff00", "#fff7d329");
          },
        });
        if (item) cells++;
      }
    return { cells, triangles: cells * 2 };
  }
}
