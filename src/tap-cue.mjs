// Shared visual input cue. It draws into the current Canvas and owns no input,
// model, timer or success state. A caller can show a tap on a cloned preview.
export function drawTapCue(
  c,
  point,
  { progress = 0, alpha = 1, size = 1 } = {},
) {
  if (!point || alpha <= 0) return;
  const phase = Math.max(0, Math.min(1, progress)),
    press = Math.sin(phase * Math.PI),
    r = (13 - press * 3) * size;
  c.save();
  c.globalAlpha = alpha;
  c.strokeStyle = "#fff9eb";
  c.fillStyle = "#fffefa";
  c.lineWidth = 2 * size;
  c.beginPath();
  c.arc(point.x, point.y, r, 0, Math.PI * 2);
  c.stroke();
  c.globalAlpha = alpha * 0.24;
  c.beginPath();
  c.arc(point.x, point.y, r + 4 + phase * 9, 0, Math.PI * 2);
  c.stroke();
  c.globalAlpha = alpha;
  c.shadowColor = "#78576b50";
  c.shadowBlur = 3 * size;
  c.beginPath();
  c.arc(point.x, point.y, 5 * size, 0, Math.PI * 2);
  c.fill();
  c.shadowBlur = 0;
  // Small glove approaches the white touch point from the lower right.
  c.translate(point.x + 6 * size, point.y + 7 * size);
  c.scale(size, size);
  c.rotate(-0.3);
  c.strokeStyle = "#a28b9b";
  c.lineWidth = 1.1;
  c.fillStyle = "#fff9ee";
  c.beginPath();
  c.moveTo(0, 16);
  c.lineTo(-3, 1);
  c.quadraticCurveTo(-4, -3, -1, -3);
  c.quadraticCurveTo(2, -3, 3, 1);
  c.lineTo(5, 9);
  c.quadraticCurveTo(12, 5, 14, 10);
  c.lineTo(15, 20);
  c.quadraticCurveTo(10, 26, 4, 23);
  c.closePath();
  c.fill();
  c.stroke();
  c.restore();
}
