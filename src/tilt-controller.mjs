const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
// Independent math, inspired by screen-frame correction in Three's historical
// orientation controller and time-based damping. Acquisition stays official.
export class TiltController {
  constructor({
    now = () => performance.now(),
    fullScale = 12,
    deadZone = 0.035,
    smoothingMs = 95,
    stableSamples = 5,
    stableRange = 0.8,
    staleMs = 750,
    anglePeriod = null,
    screenAngle = 0,
  } = {}) {
    Object.assign(this, {
      now,
      fullScale,
      deadZone,
      smoothingMs,
      stableSamples,
      stableRange,
      staleMs,
      anglePeriod,
    });
    this.closed = false;
    this.angle = screenAngle;
    this.received = 0;
    this.recalibrate();
  }
  difference(a, b) {
    let d = a - b;
    if (this.anglePeriod)
      d =
        ((((d + this.anglePeriod / 2) % this.anglePeriod) + this.anglePeriod) %
          this.anglePeriod) -
        this.anglePeriod / 2;
    return d;
  }
  recalibrate() {
    this.samples = [];
    this.baseline = null;
    this.x = 0;
    this.y = 0;
    this.ready = false;
    this.last = -Infinity;
  }
  setScreenAngle(value) {
    const angle = ((value % 360) + 360) % 360;
    if (angle === this.angle) return;
    this.angle = angle;
    this.recalibrate();
  }
  feed(data, time = this.now()) {
    if (
      this.closed ||
      !Number.isFinite(data?.roll) ||
      !Number.isFinite(data?.pitch) ||
      !Number.isFinite(time)
    )
      return false;
    if (time < this.last) return false;
    if (time - this.last > this.staleMs && this.baseline) this.recalibrate();
    this.last = time;
    this.received++;
    this.raw = { roll: data.roll, pitch: data.pitch };
    if (!this.baseline) {
      this.samples.push({ ...this.raw });
      if (this.samples.length > this.stableSamples) this.samples.shift();
      if (this.samples.length === this.stableSamples) {
        const origin = this.samples[0],
          rolls = this.samples.map((s) => this.difference(s.roll, origin.roll)),
          pitches = this.samples.map((s) =>
            this.difference(s.pitch, origin.pitch),
          );
        if (
          Math.max(...rolls) - Math.min(...rolls) <= this.stableRange &&
          Math.max(...pitches) - Math.min(...pitches) <= this.stableRange
        ) {
          this.baseline = {
            roll: origin.roll + rolls.reduce((a, b) => a + b, 0) / rolls.length,
            pitch:
              origin.pitch +
              pitches.reduce((a, b) => a + b, 0) / pitches.length,
          };
          this.ready = true;
        }
      }
    }
    return true;
  }
  sample(dt = 16, time = this.now()) {
    if (this.closed || time - this.last > this.staleMs || !this.baseline) {
      this.ready = false;
      return {
        x: 0,
        y: 0,
        ready: false,
        calibrating: !this.closed,
        received: this.received,
      };
    }
    const roll =
        this.difference(this.raw.roll, this.baseline.roll) / this.fullScale,
      pitch =
        this.difference(this.raw.pitch, this.baseline.pitch) / this.fullScale,
      a = (this.angle * Math.PI) / 180;
    const zone = (v) =>
      Math.abs(v) <= this.deadZone
        ? 0
        : Math.sign(v) *
          Math.min(1, (Math.abs(v) - this.deadZone) / (1 - this.deadZone));
    const targetX = zone(roll * Math.cos(a) + pitch * Math.sin(a)),
      targetY = zone(-roll * Math.sin(a) + pitch * Math.cos(a)),
      blend = 1 - Math.exp(-clamp(dt, 0, 100) / this.smoothingMs);
    this.x += (targetX - this.x) * blend;
    this.y += (targetY - this.y) * blend;
    this.ready = true;
    return {
      x: this.x,
      y: this.y,
      ready: true,
      calibrating: false,
      received: this.received,
    };
  }
  dispose() {
    this.closed = true;
    this.ready = false;
    this.samples = [];
    this.baseline = null;
  }
  snapshot() {
    return {
      ready: this.ready,
      received: this.received,
      screenAngle: this.angle,
      fullScale: this.fullScale,
      unit: "official-raw-unit-unconfirmed",
      calibrationSamples: this.samples.length,
    };
  }
}
