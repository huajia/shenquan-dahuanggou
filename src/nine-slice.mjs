// Returns geometry only, suitable for Canvas drawImage or renderer.sprite UVs.
// Decorations must be separate proportional sprites; don't stretch them with the paper.
const four = (v) =>
  Array.isArray(v) &&
  v.length === 4 &&
  v.every((x) => Number.isFinite(x) && x >= 0);
export function nineSlicePatches({
  sourceWidth,
  sourceHeight,
  slice,
  border = slice,
  x = 0,
  y = 0,
  width,
  height,
  center = true,
} = {}) {
  if (
    ![sourceWidth, sourceHeight, width, height].every(
      (v) => Number.isFinite(v) && v > 0,
    ) ||
    ![x, y].every(Number.isFinite) ||
    !four(slice) ||
    !four(border)
  )
    throw Error("Invalid nine-slice geometry");
  const [t, r, b, l] = slice;
  if (l + r >= sourceWidth || t + b >= sourceHeight)
    throw Error("Source slices must leave a center");
  const [dt, dr, db, dl] = border,
    horizontal = Math.min(1, width / (dl + dr || 1)),
    vertical = Math.min(1, height / (dt + db || 1));
  const sx = [0, l, sourceWidth - r, sourceWidth],
    sy = [0, t, sourceHeight - b, sourceHeight],
    dx = [x, x + dl * horizontal, x + width - dr * horizontal, x + width],
    dy = [y, y + dt * vertical, y + height - db * vertical, y + height];
  const patches = [];
  for (let row = 0; row < 3; row++)
    for (let col = 0; col < 3; col++) {
      if (!center && row === 1 && col === 1) continue;
      const sw = sx[col + 1] - sx[col],
        sh = sy[row + 1] - sy[row],
        dw = dx[col + 1] - dx[col],
        dh = dy[row + 1] - dy[row];
      if (sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0) continue;
      patches.push(
        Object.freeze({
          source: Object.freeze({
            x: sx[col],
            y: sy[row],
            width: sw,
            height: sh,
          }),
          destination: Object.freeze({
            x: dx[col],
            y: dy[row],
            width: dw,
            height: dh,
          }),
          uv: Object.freeze([
            sx[col] / sourceWidth,
            sy[row] / sourceHeight,
            sx[col + 1] / sourceWidth,
            sy[row + 1] / sourceHeight,
          ]),
        }),
      );
    }
  return Object.freeze(patches);
}
