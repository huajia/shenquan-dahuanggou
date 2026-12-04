const overlap = (a, b) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
export function spriteBounds(p) {
  return {
    left: p.x - p.w / 2,
    right: p.x + p.w / 2,
    top: p.y - p.h,
    bottom: p.y,
  };
}
export function foregroundAppearance(
  item,
  focus,
  { opacity = 0.42, blur = 1.4 } = {},
) {
  const blocked =
    !!focus &&
    item.z < focus.z &&
    overlap(spriteBounds(item), spriteBounds(focus));
  return {
    alpha: blocked ? opacity : 1,
    blur: blocked ? blur : 0,
    occluding: blocked,
  };
}
export function paintMappedTriangle(c, dst, uv, paint, overlap = 0.65) {
  const [a, b, d] = dst,
    [u, v, w] = uv,
    den = u.x * (v.y - w.y) + v.x * (w.y - u.y) + w.x * (u.y - v.y),
    area = (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x);
  if (Math.abs(den) < 1e-8 || Math.abs(area) < 1e-6) return;
  const solve = (key) => [
      (a[key] * (v.y - w.y) + b[key] * (w.y - u.y) + d[key] * (u.y - v.y)) /
        den,
      (a[key] * (w.x - v.x) + b[key] * (u.x - w.x) + d[key] * (v.x - u.x)) /
        den,
      (a[key] * (v.x * w.y - w.x * v.y) +
        b[key] * (w.x * u.y - u.x * w.y) +
        d[key] * (u.x * v.y - v.x * u.y)) /
        den,
    ],
    x = solve("x"),
    y = solve("y");
  // Offset edges by a real screen-space distance. Radial vertex expansion
  // leaves almost no coverage across the long edges of shallow triangles.
  const vertices = [a, b, d],
    orientation = Math.sign(area),
    normals = vertices.map((p, i) => {
      const q = vertices[(i + 1) % 3],
        dx = q.x - p.x,
        dy = q.y - p.y,
        length = Math.hypot(dx, dy) || 1;
      return {
        x: (orientation * dy) / length,
        y: (-orientation * dx) / length,
      };
    }),
    clip = vertices.map((p, i) => {
      const n = normals[(i + 2) % 3],
        m = normals[i],
        factor = overlap / Math.max(1e-8, 1 + n.x * m.x + n.y * m.y),
        dx = (n.x + m.x) * factor,
        dy = (n.y + m.y) * factor,
        limit = Math.min(1, (overlap * 4) / (Math.hypot(dx, dy) || 1));
      return { x: p.x + dx * limit, y: p.y + dy * limit };
    });
  c.save();
  c.beginPath();
  c.moveTo(clip[0].x, clip[0].y);
  c.lineTo(clip[1].x, clip[1].y);
  c.lineTo(clip[2].x, clip[2].y);
  c.closePath();
  c.clip();
  c.transform(x[0], y[0], x[1], y[1], x[2], y[2]);
  paint(c);
  c.restore();
}
export function textureTriangle(c, image, dst, uv) {
  paintMappedTriangle(c, dst, uv, (c) => c.drawImage(image, 0, 0));
}
export function texturedQuad(c, image, points) {
  const w = image.naturalWidth || image.width,
    h = image.naturalHeight || image.height;
  if (!w || !h) return;
  const uv = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];
  for (const ids of [
    [0, 1, 2],
    [0, 2, 3],
  ])
    textureTriangle(
      c,
      image,
      ids.map((i) => points[i]),
      ids.map((i) => uv[i]),
    );
}
// Height is authored independently of art. Replacing a patch cannot move its
// top, walkable landing or collider. Only exposed side faces are submitted.
export class HeightTerrain {
  constructor({
    heights,
    cellSize = 110,
    x = -220,
    z = -55,
    baseY = -145,
    topImage = null,
    sideImage = null,
    top = "#e9c698",
    side = "#c88e83",
  } = {}) {
    if (
      !Array.isArray(heights) ||
      !heights.length ||
      !heights[0]?.length ||
      heights.some(
        (row) =>
          row.length !== heights[0].length ||
          row.some((h) => !Number.isFinite(h) || h < 0),
      )
    )
      throw Error("Invalid terrain height grid");
    Object.assign(this, {
      heights: heights.map((row) => [...row]),
      cellSize,
      x,
      z,
      baseY,
      topImage,
      sideImage,
      top,
      side,
    });
  }
  heightAt(x, z) {
    const col = Math.floor((x - this.x) / this.cellSize),
      row = Math.floor((z - this.z) / this.cellSize);
    return this.heights[row]?.[col] ?? 0;
  }
  landing(x, z) {
    return { x, y: this.baseY + this.heightAt(x, z), z };
  }
  submit(stage, { focus = null, opacity = 0.42, blur = 1.4 } = {}) {
    let submitted = 0,
      occluding = 0;
    for (let row = 0; row < this.heights.length; row++)
      for (let col = 0; col < this.heights[row].length; col++) {
        const h = this.heights[row][col];
        if (h <= 0) continue;
        const x = this.x + col * this.cellSize,
          z = this.z + row * this.cellSize,
          size = this.cellSize,
          topY = this.baseY + h;
        const points = [
          [x, topY, z],
          [x + size, topY, z],
          [x + size, topY, z + size],
          [x, topY, z + size],
        ].map((p) => stage.project(...p));
        const sides = [];
        for (const [dc, dr, indices] of [
          [0, -1, [0, 1]],
          [1, 0, [1, 2]],
          [0, 1, [2, 3]],
          [-1, 0, [3, 0]],
        ]) {
          const neighbor = this.heights[row + dr]?.[col + dc] ?? 0;
          if (h > neighbor) {
            const [a, b] = indices,
              world = [
                [x, z],
                [x + size, z],
                [x + size, z + size],
                [x, z + size],
              ],
              bottom = indices
                .slice()
                .reverse()
                .map((i) =>
                  stage.project(
                    world[i][0],
                    this.baseY + neighbor,
                    world[i][1],
                  ),
                );
            sides.push({
              points: [points[a], points[b], ...bottom],
              shade: dc === -1 ? "#b97e80" : this.side,
            });
          }
        }
        const all = [...points, ...sides.flatMap((s) => s.points)],
          left = Math.min(...all.map((p) => p.x)),
          right = Math.max(...all.map((p) => p.x)),
          top = Math.min(...all.map((p) => p.y)),
          bottom = Math.max(...all.map((p) => p.y)),
          bounds = {
            x: (left + right) / 2,
            y: bottom,
            w: right - left,
            h: bottom - top,
            z: z + size / 2,
          };
        const style = foregroundAppearance(bounds, focus, { opacity, blur });
        if (style.occluding) occluding++;
        const item = stage.queueDraw({
          z: bounds.z,
          bounds,
          alpha: style.alpha,
          blur: style.blur,
          draw: (c) => {
            const paint = (p, color, image) => {
              stage.polygon(p, color, "#a77b77");
              if (image) texturedQuad(c, image, p);
            };
            for (const side of sides)
              paint(side.points, side.shade, this.sideImage);
            paint(points, this.top, this.topImage);
          },
        });
        if (item) submitted++;
      }
    return { submitted, occluding };
  }
}
