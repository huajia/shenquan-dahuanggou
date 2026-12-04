import { foregroundAppearance } from "./height-terrain.mjs";
import { patchMesh, drawPatch } from "./deform-patch.mjs";
// A travelling low-frequency field gives neighboring plants a common wave.
// Higher-frequency motion is small and strongest near the free end.
export class WindField {
  constructor({ wavelength = 210, speed = 0.85, strength = 1 } = {}) {
    Object.assign(this, { wavelength, speed, strength });
  }
  sample(x, z, time) {
    const clock = time * 0.001 * this.speed,
      phase = ((x * 0.8 + z * 0.6) / this.wavelength) * Math.PI * 2 - clock,
      main = Math.sin(phase),
      gust = 0.68 + 0.22 * Math.sin(clock + z * 0.002);
    return (
      this.strength * (main * gust + 0.08 * Math.sin(phase * 2 + clock * 3))
    );
  }
}
export class GrassField {
  constructor({ patches = [], wind = new WindField(), image = null } = {}) {
    Object.assign(this, { patches, wind, image });
    this.updatedBlades = 0;
  }
  submit(stage, { time = 0, terrain = null, focus = null } = {}) {
    this.updatedBlades = 0;
    let submitted = 0;
    for (const patch of this.patches) {
      const base = terrain?.landing(patch.x, patch.z) ?? {
          x: patch.x,
          y: -145,
          z: patch.z,
        },
        p = stage.project(base.x, base.y, base.z),
        count = patch.count ?? 9,
        item = {
          x: p.x,
          y: p.y + 4 * p.scale,
          w: 90 * p.scale,
          h: 68 * p.scale,
          z: base.z,
        },
        style = foregroundAppearance(item, focus, { opacity: 0.48, blur: 1 });
      const visible = stage.queueDraw({
        z: base.z,
        bounds: item,
        ...style,
        draw: (c) => {
          for (let i = 0; i < count; i++) {
            this.updatedBlades++;
            const x = base.x + (i / (count - 1) - 0.5) * 66,
              z = base.z + Math.sin(i * 2.4) * 9,
              height = 26 + ((i * 13) % 26),
              root = stage.project(x, base.y, z),
              bend = this.wind.sample(x, z, time) * (height * 0.24),
              scale = root.scale;
            c.save();
            c.translate(root.x, root.y);
            c.scale(scale, scale);
            if (this.image) {
              const mesh = patchMesh({
                width: 12,
                height,
                columns: 1,
                rows: 3,
                deform: (x, y, u, v) => ({
                  x: x + bend * (1 - v) * (1 - v),
                  y,
                }),
              });
              drawPatch(c, this.image, mesh);
            } else {
              c.fillStyle = ["#94b494", "#a8bf9b", "#bdd1a6"][i % 3];
              c.beginPath();
              c.moveTo(-3, 0);
              c.bezierCurveTo(
                -5 + bend * 0.18,
                -height * 0.35,
                bend * 0.55 - 3,
                -height * 0.75,
                bend,
                -height,
              );
              c.bezierCurveTo(
                bend * 0.55 + 5,
                -height * 0.65,
                5 + bend * 0.12,
                -height * 0.2,
                3,
                0,
              );
              c.closePath();
              c.fill();
            }
            c.restore();
          }
        },
      });
      if (visible) submitted++;
    }
    return { submitted };
  }
}
