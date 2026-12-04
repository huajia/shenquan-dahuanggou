import { HeightField } from "./height-field.mjs";

export const golfTerrainProfiles = Object.freeze({
  gentle: Object.freeze({
    width: 264,
    depth: 180,
    cols: 33,
    rows: 23,
    relief: 15,
    lane: 42,
    green: 23,
    cup: 11,
    bends: 0.45,
  }),
  rolling: Object.freeze({
    width: 432,
    depth: 248,
    cols: 54,
    rows: 31,
    relief: 30,
    lane: 34,
    green: 19,
    cup: 9,
    bends: 0.76,
  }),
  steep: Object.freeze({
    width: 640,
    depth: 320,
    cols: 80,
    rows: 40,
    relief: 48,
    lane: 28,
    green: 17,
    cup: 7,
    bends: 1,
  }),
});

const blend = (a, b, t) => a + (b - a) * t;
function ease(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function randomAt(seed, column, row) {
  let hash = seed ^ Math.imul(column, 0x1f123bb5) ^ Math.imul(row, 0x5f356495);
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
}

function noise(seed, x, z) {
  const ix = Math.floor(x),
    iz = Math.floor(z),
    u = ease(x - ix),
    v = ease(z - iz);
  return blend(
    blend(randomAt(seed, ix, iz), randomAt(seed, ix + 1, iz), u),
    blend(randomAt(seed, ix, iz + 1), randomAt(seed, ix + 1, iz + 1), u),
    v,
  );
}

export function generateGolfTerrain({ seed = 1, difficulty = "gentle" } = {}) {
  const profile = Object.hasOwn(golfTerrainProfiles, difficulty)
    ? golfTerrainProfiles[difficulty]
    : null;
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff || !profile)
    throw Error("Invalid golf terrain seed or difficulty");
  const { width, depth, cols, rows, relief, lane, green, cup, bends } = profile;
  const x0 = -width / 2,
    z0 = -depth / 2,
    cellX = width / cols,
    cellZ = depth / rows;
  const phase = randomAt(seed, 7, 4) * Math.PI * 2;
  const laneAt = (u) =>
    bends *
    depth *
    (0.16 * Math.sin(u * 5.2 + phase) + 0.048 * Math.sin(u * 12 - phase));
  const tee = [x0 + width * 0.11, laneAt(0.11)],
    goal = [x0 + width * 0.89, laneAt(0.89)];
  const pinDistance = (x, z, [px, pz]) => Math.hypot(x - px, z - pz);
  function height(x, z) {
    const u = (x - x0) / width,
      v = (z - z0) / depth,
      distance = Math.abs(z - laneAt(u));
    const macro = noise(seed, u * 4.4 + 1.1, v * 3.7 + 2.3);
    const detail = noise(seed ^ 0x19ad, u * 10.4 + 5, v * 8.6 + 7);
    const flank = ease((distance - lane * 0.45) / (lane * 1.4));
    const ridge = Math.pow(Math.max(0, Math.cos(u * 13 + phase + v * 4)), 3);
    const basin = Math.pow(Math.max(0, Math.sin(u * 15 - v * 8 + phase)), 5);
    const hills =
      relief *
      (0.36 +
        macro * 0.59 +
        detail * 0.16 +
        flank * (ridge * 0.55 - basin * 0.37));
    const route =
      relief *
      (0.46 +
        0.17 * Math.sin(u * 7 + phase) +
        0.075 * Math.sin(u * 15 - phase));
    const skirt = ease(Math.min(u, 1 - u, v, 1 - v) * 12);
    let result = blend(route, hills, flank) * blend(0.58, 1, skirt);
    result = blend(
      relief * 0.51,
      result,
      ease((pinDistance(x, z, tee) - 12) / 28),
    );
    return blend(
      relief * 0.46,
      result,
      ease((pinDistance(x, z, goal) - green * 0.61) / 30),
    );
  }
  const heights = Array.from({ length: rows + 1 }, (_, row) =>
    Array.from({ length: cols + 1 }, (_, col) =>
      height(x0 + col * cellX, z0 + row * cellZ),
    ),
  );
  const field = new HeightField({ heights, x: x0, z: z0, cellX, cellZ });
  return {
    field,
    tee,
    goal,
    seed,
    difficulty,
    green,
    cup,
    fairway(x, z) {
      return Math.abs(z - laneAt((x - x0) / width)) < lane * 0.62;
    },
  };
}
