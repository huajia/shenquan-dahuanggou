const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
// Input is the normalized RMS produced from an officially granted audio stream.
// It measures sound energy; it does not claim to recognize speech or breath.
export class WindController {
  constructor() {
    this.noise = [];
    this.calibrationMs = 0;
    this.floor = 0.02;
    this.value = 0;
    this.ready = false;
  }
  calibrate(level, dt) {
    if (this.ready) return;
    this.calibrationMs += Math.max(0, dt);
    if (Number.isFinite(level)) {
      this.noise.push(clamp(level, 0, 1));
      if (this.noise.length > 64) this.noise.shift();
    }
    if (this.calibrationMs >= 700 && this.noise.length >= 5) {
      const sorted = [...this.noise].sort((a, b) => a - b);
      this.floor = sorted[Math.floor((sorted.length - 1) * 0.3)];
      this.ready = true;
    }
  }
  sample(level, dt) {
    if (!Number.isFinite(level)) return { ready: false, wind: 0 };
    if (!this.ready) return { ready: false, wind: 0 };
    const threshold = Math.min(0.85, Math.max(0.035, this.floor + 0.025)),
      target = clamp((level - threshold) / 0.38, 0, 1),
      blend =
        1 -
        Math.exp(
          -Math.min(80, Math.max(0, dt)) / (target > this.value ? 80 : 180),
        );
    this.value += (target - this.value) * blend;
    return { ready: true, wind: this.value };
  }
  snapshot() {
    return { ready: this.ready, noiseFloor: this.floor, wind: this.value };
  }
}
