// World locations remain independent of observation. Meshes, sprites and hit
// anchors use the same camera, including directly edited yaw and elevation.
export class H2DCamera {
  #basis;
  constructor({
    cx = 195,
    cy = 360,
    yaw = 0,
    elevation = Math.PI / 6,
    distance = 620,
    focal = 620,
  } = {}) {
    Object.assign(this, { cx, cy, yaw, elevation, distance, focal });
  }
  project(x, height = 0, z = 0) {
    if (
      !this.#basis ||
      this.#basis.yaw !== this.yaw ||
      this.#basis.elevation !== this.elevation
    ) {
      const { yaw, elevation } = this;
      this.#basis = {
        yaw,
        elevation,
        ca: Math.cos(yaw),
        sa: Math.sin(yaw),
        ce: Math.cos(elevation),
        se: Math.sin(elevation),
      };
    }
    const { ca, sa, ce, se } = this.#basis,
      rx = x * ca - z * sa,
      rz = x * sa + z * ca;
    const depth = this.distance + rz * ce - height * se,
      scale = this.focal / Math.max(20, depth);
    return {
      x: this.cx + rx * scale,
      y: this.cy - (height * ce + rz * se) * scale,
      scale,
      depth,
      visible: depth > 20,
    };
  }
  orbit(delta) {
    if (Number.isFinite(delta)) this.yaw += delta;
  }
  snapshot() {
    return {
      yaw: this.yaw,
      elevationDegrees: (this.elevation * 180) / Math.PI,
      distance: this.distance,
    };
  }
}
