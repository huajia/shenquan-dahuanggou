export function postcard(
  source: HTMLCanvasElement,
  overlay: HTMLCanvasElement,
  day: number,
  species: number,
  residents: number,
) {
  const portrait = source.height > source.width,
    w = portrait ? 1080 : 1440,
    h = portrait ? 1440 : 1080,
    border = portrait ? 52 : 48;
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = "#faf4e3";
  ctx.fillRect(0, 0, w, h);
  const dx = border,
    dy = border,
    dw = w - border * 2,
    dh = h - border * 2 - 150;
  const scale = Math.max(dw / source.width, dh / source.height),
    sw = dw / scale,
    sh = dh / scale,
    sx = (source.width - sw) / 2,
    sy = (source.height - sh) / 2;
  ctx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
  const rx = overlay.width / source.width,
    ry = overlay.height / source.height;
  ctx.drawImage(overlay, sx * rx, sy * ry, sw * rx, sh * ry, dx, dy, dw, dh);
  ctx.strokeStyle = "#b6b191";
  ctx.lineWidth = 2;
  ctx.strokeRect(dx, dy, dw, dh);
  // Quiet deterministic fibre flecks, drawn only while making a photograph.
  for (let n = 0; n < 1000; n++) {
    const x = (n * 179.43) % w,
      y = (n * 83.67) % h;
    if (x > dx && x < dx + dw && y > dy && y < dy + dh) continue;
    ctx.fillStyle = n % 2 ? "#bfae7b14" : "#fffdf580";
    ctx.fillRect(x, y, 1 + (n % 3), 0.7);
  }
  ctx.fillStyle = "#596e43";
  ctx.font = '600 43px "Microsoft YaHei",sans-serif';
  ctx.fillText(`我的动物园 · 第 ${day} 天`, border, h - 110);
  ctx.fillStyle = "#8c8d70";
  ctx.font = '22px "Microsoft YaHei",sans-serif';
  ctx.fillText(`${species} 种邻居 / ${residents} 位居民`, border, h - 65);
  ctx.font = "15px Georgia,serif";
  ctx.fillText("LITTLE ISLAND FIELD NOTES", border, h - 34);
  ctx.save();
  ctx.translate(w - 102, h - 85);
  ctx.rotate(0.14);
  ctx.fillStyle = "#e2bd7b";
  ctx.beginPath();
  for (let n = 0; n < 12; n++) {
    const a = (n * Math.PI) / 6,
      r = n % 2 ? 25 : 33;
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#fff8df";
  ctx.font = "29px Georgia";
  ctx.textAlign = "center";
  ctx.fillText("✿", 0, 10);
  ctx.restore();
  return out;
}
