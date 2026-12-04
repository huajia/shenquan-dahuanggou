import { regionAt, REGION_NAMES } from "./regions.mjs";
import { landWarning } from "./land-change.mjs";
import { ensureEcology, sampleClimate, natureHash } from "./ecology.mjs";
import { SIDE, TILE } from "./model.mjs";
import { groundY } from "./city-world";
import { treeLayout } from "./plant-layout.mjs";
export class ClimateView {
  lastRevision = -1;
  data = new Uint8Array(SIDE * SIDE * 4);
  inspect = false;
  probe: { x: number; z: number } | null = null;
  ground = new Uint8Array(SIDE * SIDE * 4);
  regions = new Uint8Array(SIDE * SIDE * 4);
  constructor(private view: any) {}
  refresh(model: any) {
    const e = ensureEcology(model),
      c = model.climate;
    if (!c || this.lastRevision === e.revision) return;
    this.lastRevision = e.revision;
    const roots = treeLayout(model).mask;
    for (let i = 0; i < model.cells.length; i++) {
      this.data[i * 4] = Math.round(e.snow[i] * 255);
      this.data[i * 4 + 1] = Math.round(c.heat[i] * 255);
      this.data[i * 4 + 2] = Math.round(c.moisture[i] * 255);
      this.data[i * 4 + 3] = Math.round(
        Math.min(1, Math.max(0, -c.temperature[i] / 6)) * 255,
      );
      const warn = landWarning(model, i);
      this.regions[i * 4] = regionAt(model, i);
      this.regions[i * 4 + 1] = warn
        ? Math.round((0.25 + warn.progress * 0.75) * 255)
        : 0;
      this.regions[i * 4 + 2] = warn?.kind === "sink" ? 255 : 0;
      this.ground[i * 4] = model.cells[i] === TILE.forest ? 255 : 0;
      this.ground[i * 4 + 1] =
        model.cells[i] === TILE.water ? 255 : roots[i] ? 128 : 0;
      this.ground[i * 4 + 2] = Math.round(
        Math.min(1, model.heights[i] / 9) * 255,
      );
      this.ground[i * 4 + 3] = Math.round(
        Math.max(0, Math.min(1, model.worldLife?.plants[i] ?? 0.8)) * 255,
      );
    }
    this.view.setHabitatClimate(this.data, SIDE, this.ground, this.regions);
  }
  describe(model: any) {
    const p = this.probe ?? { x: 24, z: 24 },
      c = sampleClimate(model, p.x, p.z);
    const i = Math.floor(p.z) * SIDE + Math.floor(p.x),
      warning = landWarning(model, i);
    return `${REGION_NAMES[regionAt(model, i)]} · ${warning ? `岸线变化预警 ${warning.seconds}秒 · ` : ""}${c.temperature.toFixed(1)}°C · 降水 ${Math.round(c.rain * 100)}% · 土壤水分 ${Math.round(c.moisture * 100)}%${c.shelter > 1 ? " · 背风坡" : c.rain > 0.5 ? " · 迎风湿润" : ""}${c.heat > 0.15 ? " · 热源附近" : ""}${c.snow > 0.15 ? " · 有积雪" : ""}`;
  }
  draw(
    ctx: CanvasRenderingContext2D,
    model: any,
    stamp: number,
    showOverlay = true,
  ) {
    if (!model.climate) return;
    const e = ensureEcology(model),
      c = model.climate;
    ctx.save();
    if (this.inspect && showOverlay) {
      for (let z = 4; z < SIDE - 3; z += 3)
        for (let x = 4; x < SIDE - 3; x += 3) {
          const i = z * SIDE + x;
          if (model.cells[i] === TILE.sea) continue;
          const [px, py] = this.view.worldToScreen([
            x + 0.5,
            groundY(model, x + 0.5, z + 0.5) + 0.05,
            z + 0.5,
          ]);
          if (px < 0 || px > innerWidth || py < 60 || py > innerHeight - 100)
            continue;
          const t = Math.max(0, Math.min(1, (c.temperature[i] + 10) / 55));
          ctx.fillStyle = `hsla(${220 - t * 200},58%,62%,.36)`;
          ctx.beginPath();
          ctx.ellipse(px, py, 7, 3.5, 0, 0, Math.PI * 2);
          ctx.fill();
        }
    }
    let clouds = 0;
    for (let i = 0; i < model.cells.length; i++) {
      if (
        !e.vents[i] &&
        !(
          clouds < 4 &&
          model.heights[i] >= 4 &&
          c.rain[i] > 0.28 &&
          natureHash(i) % 11 === 0
        )
      )
        continue;
      const hot = !!e.vents[i];
      if (!hot) clouds++;
      const [x, y] = this.view.worldToScreen([
        (i % SIDE) + 0.5,
        groundY(model, (i % SIDE) + 0.5, Math.floor(i / SIDE) + 0.5) +
          (hot ? 0.55 : 1.05),
        Math.floor(i / SIDE) + 0.5,
      ]);
      const unit = Math.min(
        22,
        Math.max(5, (innerHeight * this.view.getCamera().zoom) / 48),
      );
      for (let k = 0; k < 3; k++) {
        const t = (stamp / 3500 + k * 0.34) % 1;
        ctx.globalAlpha = (1 - t) * (hot ? 0.3 : 0.18);
        ctx.fillStyle = hot ? "#f7e9cf" : "#e7eee5";
        ctx.beginPath();
        ctx.ellipse(
          x + Math.sin(i + t * 3) * unit * t,
          y - t * unit * 3,
          unit * (0.25 + t * 0.55),
          unit * (0.15 + t * 0.28),
          -0.2,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
      if (!hot && c.rain[i] > 0.35) {
        ctx.strokeStyle = c.temperature[i] < 0 ? "#f4f6ef" : "#b1d4dd";
        ctx.lineWidth = 1.2;
        ctx.globalAlpha = 0.45;
        for (let n = 0; n < 5; n++) {
          const t = (stamp / 900 + n * 0.21) % 1,
            xx = x + (n - 2) * unit * 0.2,
            yy = y + unit * t;
          ctx.beginPath();
          ctx.moveTo(xx, yy);
          ctx.lineTo(xx - 1, yy + (c.temperature[i] < 0 ? 1 : 4));
          ctx.stroke();
        }
      }
    }
    if (showOverlay) {
      for (const cloud of model.encounterClouds ?? []) {
        const [x, y] = this.view.worldToScreen([
          cloud.x,
          groundY(model, cloud.x, cloud.z) + 0.5,
          cloud.z,
        ]);
        const life = Math.min(1, Math.max(0, (cloud.until - model.time) / 2.4)),
          u = Math.max(
            9,
            Math.min(35, (innerHeight * this.view.getCamera().zoom) / 55),
          );
        ctx.globalAlpha = Math.min(1, life * 4);
        ctx.fillStyle = "#f2ecdc";
        ctx.strokeStyle = "#9a8a6d";
        ctx.lineWidth = 1.2;
        for (let n = 0; n < 7; n++) {
          const angle = (n / 7) * Math.PI * 2 + model.time * 1.6,
            xx = x + Math.cos(angle) * u * 0.55,
            yy = y + Math.sin(angle) * u * 0.3;
          ctx.beginPath();
          ctx.ellipse(xx, yy, u * 0.5, u * 0.32, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        ctx.fillStyle = "#d3ad60";
        ctx.font = u * 0.8 + "px serif";
        ctx.fillText(
          cloud.kind === "territory" ? "✦" : "★",
          x - u * 0.2,
          y - u * 0.5,
        );
      }
      for (const effect of model.cycle?.effects ?? []) {
        const [x, y] = this.view.worldToScreen([
          effect.x,
          groundY(model, effect.x, effect.z) + 0.4,
          effect.z,
        ]);
        ctx.globalAlpha = 0.3;
        ctx.fillStyle = ["drought", "cold", "storm"].includes(effect.kind)
          ? "#c3b6cf"
          : "#d1e9ab";
        ctx.beginPath();
        ctx.ellipse(x, y, 18 + Math.sin(stamp / 500) * 3, 8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.8;
        ctx.font = "18px serif";
        ctx.fillStyle = "#677c5a";
        ctx.fillText(
          {
            rain: "☂",
            abundance: "❦",
            warmth: "☀",
            drought: "♨",
            cold: "❄",
            storm: "ϟ",
          }[effect.kind] ?? "❦",
          x - 8,
          y - 10,
        );
      }
    }
    ctx.restore();
  }
}
