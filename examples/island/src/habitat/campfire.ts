import { MeshBuilder, PATTERN } from "@/gen/mesh";
import { translation } from "@/core/mat4";
import { groundY } from "./city-world";
import { SIDE, TILE } from "./model.mjs";
export class Campfire {
  handles: any[] = [];
  site: { x: number; z: number } | null = null;
  visible = false;
  constructor(private view: any) {}
  rebuild(model: any) {
    for (const h of this.handles) h.release();
    this.handles = [];
    this.site = null;
    let best = -1,
      distance = Infinity;
    for (let i = 0; i < model.cells.length; i++)
      if (model.cells[i] === TILE.bare || model.cells[i] === TILE.path) {
        const x = i % SIDE,
          z = Math.floor(i / SIDE);
        if (x >= 24 && x <= 27 && z >= 31 && z <= 34) continue;
        const d = Math.hypot(x - 25, z - 31);
        if (d < distance) {
          distance = d;
          best = i;
        }
      }
    if (best < 0) return;
    const x = (best % SIDE) + 0.5,
      z = Math.floor(best / SIDE) + 0.5,
      y = groundY(model, x, z) + 0.02;
    this.site = { x, z };
    const base = new MeshBuilder({ ink: "zoo-camp" });
    base.setColor("#b8aa8e").setPattern(PATTERN.rock);
    for (let n = 0; n < 9; n++) {
      const a = (n * Math.PI * 2) / 9,
        cx = Math.cos(a) * 0.46,
        cz = Math.sin(a) * 0.46;
      base.box([cx - 0.1, 0, cz - 0.09], [cx + 0.1, 0.15, cz + 0.09]);
    }
    base.setColor("#98704e").setPattern(PATTERN.bark);
    base.box([-0.34, 0.08, -0.09], [0.34, 0.21, 0.09]);
    base.box([-0.09, 0.12, -0.32], [0.09, 0.25, 0.32]);
    const logs = this.view.stage.spawnMesh(base.build(), translation(x, y, z));
    this.handles.push(logs);
    for (let n = 0; n < 2; n++) {
      const flame = new MeshBuilder({ ink: "zoo-flame" + n });
      flame.setPattern(PATTERN.glow).setColor(n ? "#ffe9a1" : "#f3b263");
      flame.lathe(
        [
          [0.04, 0],
          [n ? 0.11 : 0.22, 0.08],
          [n ? 0.09 : 0.16, 0.3],
          [0, n ? 0.5 : 0.65],
        ],
        { segments: 6 },
      );
      const h = this.view.stage.spawnMesh(
        flame.build(),
        translation(x + (n ? 0.09 : 0), y + 0.18, z),
      );
      h.setParams(1);
      this.handles.push(h);
    }
    this.handles.forEach((h) => h.setVisible(false));
    this.visible = false;
  }
  update(signals: any) {
    const show = signals.time.isNight || signals.time.isDusk;
    if (show !== this.visible) {
      this.handles.forEach((h) => h.setVisible(show));
      this.visible = show;
    }
    if (!show) return;
    for (let n = 1; n < this.handles.length; n++) {
      const h = this.handles[n],
        m = Array.from(h.base) as number[],
        f = 1 + Math.sin(signals.time.seconds * 8 + n) * 0.07;
      m[5] *= f;
      h.setMatrix(m);
      h.setParams(0.85 + Math.sin(signals.time.seconds * 6 + n) * 0.15);
    }
  }
}
