// Three local bone pivots. All vertices at/below the root have zero displacement.
export const PLANT_BONES = [
  { id: "root", parent: -1, pivot: 0 },
  { id: "stem", parent: 0, pivot: 0.28 },
  { id: "crown", parent: 1, pivot: 0.67 },
];
export function plantStrip(segments = 12) {
  const position = [],
    uv = [];
  for (let i = 0; i < segments; i++) {
    const a = i / segments,
      b = (i + 1) / segments;
    for (const [x, y] of [
      [0, a],
      [1, a],
      [1, b],
      [0, a],
      [1, b],
      [0, b],
    ]) {
      position.push(x - 0.5, y, 0);
      uv.push(x, y);
    }
  }
  return { position, uv };
}
export function plantBend(height, phase, wind = 1) {
  const y = Math.max(0, height);
  return (
    Math.sin(phase) *
    wind *
    (Math.max(0, y - 0.28) ** 2 * 0.65 + Math.max(0, y - 0.67) ** 2 * 0.35)
  );
}
