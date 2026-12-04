import { pickVisibleTarget } from "./visible-targets.mjs";

export function seedRandom(seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw RangeError("Expected uint32 seed");
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let bits = Math.imul(state ^ (state >>> 15), state | 1);
    bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
    return ((bits ^ (bits >>> 14)) >>> 0) / 0x100000000;
  };
}

// One terrain name per cell. Region size uses four connected neighbours.
export function indexHabitat(rows) {
  const width = rows[0]?.length,
    height = rows.length;
  if (
    !width ||
    !rows.every(
      (row) =>
        Array.isArray(row) &&
        row.length === width &&
        row.every((t) => typeof t === "string" && t),
    )
  ) {
    throw TypeError("Expected rectangular terrain rows");
  }
  const terrain = rows.flat();
  const regionSize = new Uint32Array(terrain.length);
  const neighbours = (index) => {
    const result = [];
    if (index % width) result.push(index - 1);
    if (index % width < width - 1) result.push(index + 1);
    if (index >= width) result.push(index - width);
    if (index + width < terrain.length) result.push(index + width);
    return result;
  };
  for (let start = 0; start < terrain.length; start++) {
    if (regionSize[start]) continue;
    const region = [start];
    regionSize[start] = 1;
    for (let head = 0; head < region.length; head++) {
      for (const next of neighbours(region[head])) {
        if (!regionSize[next] && terrain[next] === terrain[start]) {
          regionSize[next] = 1;
          region.push(next);
        }
      }
    }
    for (const index of region) regionSize[index] = region.length;
  }
  return { width, height, terrain, regionSize, neighbours };
}

export function placeResidents(map, rules, seed, occupied = []) {
  const random = seedRandom(seed),
    used = new Set(occupied),
    residents = [],
    missing = [];
  const ids = new Set();
  for (const { id, terrain, count, minRegion = 1, beside = [] } of rules) {
    if (
      !id ||
      ids.has(id) ||
      !Array.isArray(terrain) ||
      !terrain.length ||
      !Array.isArray(beside) ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      !Number.isSafeInteger(minRegion) ||
      minRegion < 1
    )
      throw TypeError("Invalid habitat rule: " + id);
    ids.add(id);
    const candidates = [];
    for (let i = 0; i < map.terrain.length; i++) {
      if (
        used.has(i) ||
        !terrain.includes(map.terrain[i]) ||
        map.regionSize[i] < minRegion
      )
        continue;
      if (
        beside.length &&
        !map.neighbours(i).some((n) => beside.includes(map.terrain[n]))
      )
        continue;
      candidates.push(i);
    }
    const available = Math.min(candidates.length, count);
    for (let n = 0; n < available; n++) {
      const pick = Math.floor(random() * candidates.length);
      const index = candidates[pick];
      candidates[pick] = candidates.at(-1);
      candidates.pop();
      used.add(index);
      residents.push({
        id: id + "-" + (n + 1),
        species: id,
        index,
        x: index % map.width,
        y: Math.floor(index / map.width),
      });
    }
    if (available < count)
      missing.push({ species: id, count: count - available });
  }
  return { residents, missing };
}

// File paths use SVG-local coordinates. A single compiled path serves paint and hit testing.
export function compileSprite(asset) {
  if (!Array.isArray(asset.parts)) throw TypeError("Missing vector parts");
  if (![asset.width, asset.height].every((n) => Number.isFinite(n) && n > 0))
    throw RangeError("Invalid sprite size");
  const anchor = asset.anchor ?? [asset.width / 2, asset.height];
  if (anchor.length !== 2 || !anchor.every(Number.isFinite))
    throw TypeError("Invalid sprite anchor");
  const parts = asset.parts.map((part) => {
    const matrix = part.matrix ?? [1, 0, 0, 1, 0, 0];
    if (
      matrix.length !== 6 ||
      !matrix.every(Number.isFinite) ||
      typeof part.d !== "string" ||
      !["evenodd", "nonzero"].includes(part.fillRule ?? "nonzero")
    )
      throw TypeError("Invalid vector path");
    const path = new Path2D();
    path.addPath(new Path2D(part.d), new DOMMatrix(matrix));
    return {
      path,
      fill: part.fill,
      rule: part.fillRule ?? "nonzero",
      id: part.id,
    };
  });
  return { parts, anchor };
}

export function paintSprite(ctx, sprite) {
  const { art, x, y, sx = 1, sy = 1 } = sprite;
  if (sprite.visible === false || !sx || !sy) return;
  ctx.save();
  try {
    ctx.translate(x, y);
    ctx.scale(sx, sy);
    ctx.translate(-art.anchor[0], -art.anchor[1]);
    for (const part of art.parts) {
      ctx.fillStyle = part.fill;
      ctx.fill(part.path, part.rule);
    }
  } finally {
    ctx.restore();
  }
}

// Sprites must be supplied in the same back-to-front sequence as painting.
export function pickSprite(ctx, sprites, point) {
  ctx.save();
  try {
    ctx.resetTransform();
    const targets = sprites.map((sprite) => ({
      visible: sprite.visible,
      blocksPointer: sprite.blocksPointer,
      sprite,
      hit(p) {
        const { art, x, y, sx = 1, sy = 1 } = sprite;
        if (!sx || !sy) return false;
        const u = (p.x - x) / sx + art.anchor[0],
          v = (p.y - y) / sy + art.anchor[1];
        return art.parts.some((part) =>
          ctx.isPointInPath(part.path, u, v, part.rule),
        );
      },
    }));
    return pickVisibleTarget(targets, point)?.sprite ?? null;
  } finally {
    ctx.restore();
  }
}

export const habitatWorldPlugin = {
  id: "habitat-world",
  apiVersion: 1,
  provides: ["habitat-world"],
  install() {},
  register(registry) {
    registry.provide(this.id, "habitat-world", {
      seedRandom,
      indexHabitat,
      placeResidents,
      compileSprite,
      paintSprite,
      pickSprite,
    });
  },
};
