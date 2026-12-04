const axes = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];
const zero = Object.freeze([0, 0, 0]);
const clamp01 = (value) => Math.max(0, Math.min(1, value));

// Frozen for each physics tick. The renderer and terrain sweep use these same parts.
export function paperBody(radius, step, speed, seed = 0, strength = 1) {
  const weight = clamp01(speed / 48) * clamp01(strength);
  if (!weight) return [{ id: 0, offset: zero, radius }];
  return [
    { id: 0, offset: zero, radius: radius * (1 - weight * 0.14) },
    ...axes.map((axis, index) => {
      const phase =
        step * (0.24 + index * 0.011) + seed * 0.17 + index * 2.39996;
      const size = radius * (0.64 + 0.06 * Math.sin(phase));
      const reach = radius * (1.025 + 0.115 * Math.cos(phase * 0.79));
      return {
        id: index + 1,
        offset: axis.map((value) => value * weight * (reach - size)),
        radius: radius + (size - radius) * weight,
      };
    }),
  ];
}

export function moveInkAnchor(point, frame, speed, phase = 0, amplitude = 1) {
  const weight = clamp01(speed / 18) * amplitude;
  if (!weight) return point;
  const angle = frame * 0.27 + phase;
  return [
    point[0] + Math.sin(angle) * 0.94 * weight,
    point[1] + Math.cos(angle * 1.13) * 0.69 * weight,
    point[2] + Math.sin(angle * 0.83 + 0.6) * 0.84 * weight,
  ];
}

// Use the same deformed endpoints and radius passed to the renderer.
export function inkLimbContact({ from, to, radius }, center, probeRadius = 0) {
  const axis = to.map((value, index) => value - from[index]);
  const offset = center.map((value, index) => value - from[index]);
  const size = axis.reduce((sum, value) => sum + value ** 2, 0);
  const along = size
    ? clamp01(
        axis.reduce((sum, value, index) => sum + value * offset[index], 0) /
          size,
      )
    : 0;
  const nearest = from.map((value, index) => value + axis[index] * along);
  const delta = center.map((value, index) => value - nearest[index]);
  const length = Math.hypot(...delta);
  if (length > radius + probeRadius) return null;
  // A coincident center needs a normal perpendicular to the limb.
  const tangent =
    Math.abs(axis[0]) > Math.abs(axis[2])
      ? [-axis[1], axis[0], 0]
      : [0, axis[2], -axis[1]];
  const normal = length
    ? delta.map((value) => value / length)
    : size
      ? tangent.map((value) => value / Math.hypot(...tangent))
      : [0, 1, 0];
  return {
    point: nearest.map((value, index) => value + normal[index] * radius),
    normal,
    depth: radius + probeRadius - length,
  };
}
