const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const unit = (v) => {
  const n = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / n, y: v.y / n, z: v.z / n };
};
export class EnvironmentLight {
  constructor({
    direction = { x: -0.65, y: 0.72, z: 0.28 },
    ambient = 0.42,
    diffuse = 0.7,
  } = {}) {
    this.direction = unit(direction);
    this.ambient = ambient;
    this.diffuse = diffuse;
  }
  incidence(normal) {
    const n = unit(normal),
      l = this.direction;
    return clamp(n.x * l.x + n.y * l.y + n.z * l.z);
  }
  shade(hex, normal, { occlusion = 0 } = {}) {
    const v = parseInt(hex.replace("#", ""), 16),
      base = [(v >> 16) & 255, (v >> 8) & 255, v & 255],
      d = this.incidence(normal),
      amount =
        (this.ambient + this.diffuse * d) * (1 - clamp(occlusion) * 0.35),
      warm = [14, 8, -6],
      cool = [-7, 1, 11];
    return (
      "rgb(" +
      base
        .map((v, i) =>
          Math.round(
            clamp(v * amount + warm[i] * d + cool[i] * (1 - d), 0, 255),
          ),
        )
        .join(",") +
      ")"
    );
  }
  leafNormal(bend, orientation = 0) {
    return unit({
      x: orientation * 0.35 - bend * 0.7,
      y: 0.32 + bend * 0.45,
      z: 0.75,
    });
  }
  shadow(origin, terrain, { maxDistance = 1000 } = {}) {
    const d = this.direction,
      point = (t) => ({
        x: origin.x - d.x * t,
        y: origin.y - d.y * t,
        z: origin.z - d.z * t,
      }),
      above = (t) => {
        const p = point(t);
        return p.y - terrain.landing(p.x, p.z).y;
      };
    let lo = 0,
      hi = 0;
    for (let i = 1; i <= 32; i++) {
      hi = (i / 32) * maxDistance;
      if (above(hi) <= 0) break;
      lo = hi;
    }
    if (above(hi) > 0) return null;
    for (let i = 0; i < 14; i++) {
      const m = (lo + hi) / 2;
      if (above(m) > 0) lo = m;
      else hi = m;
    }
    const p = point(hi);
    return terrain.landing(p.x, p.z);
  }
}
export const meadowSun = new EnvironmentLight();
