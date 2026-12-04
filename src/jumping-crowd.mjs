// A shared beat selects a percentage of available actors, without a queue.
export class JumpingCrowd {
  constructor({ ratio = 0.5, periodMs = 1800, jumpMs = 1150, seed = 73 } = {}) {
    if (
      !Number.isFinite(ratio) ||
      ratio <= 0 ||
      ratio > 1 ||
      !Number.isFinite(periodMs) ||
      !Number.isFinite(jumpMs) ||
      jumpMs <= 0 ||
      periodMs < jumpMs
    )
      throw Error("Invalid crowd beat");
    Object.assign(this, { ratio, periodMs, jumpMs, seed: seed >>> 0 || 73 });
    this.time = 0;
    this.beat = -1;
    this.selected = new Set();
  }
  random() {
    let x = this.seed;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.seed = x >>> 0;
    return this.seed / 4294967296;
  }
  update(dt, ids) {
    if (!Number.isFinite(dt) || dt < 0) return;
    this.time += dt;
    const beat = Math.floor(this.time / this.periodMs);
    if (beat === this.beat) return;
    this.beat = beat;
    const bag = [...ids];
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    this.selected = new Set(
      bag.slice(
        0,
        Math.min(bag.length, Math.max(1, Math.round(bag.length * this.ratio))),
      ),
    );
  }
  height(id) {
    const phase = this.time % this.periodMs;
    if (!this.selected.has(id) || phase >= this.jumpMs) return 0;
    return Math.sin((phase / this.jumpMs) * Math.PI) * 32;
  }
  eligible(id) {
    return this.selected.has(id) && this.time % this.periodMs < this.jumpMs;
  }
  snapshot() {
    return {
      ratio: this.ratio,
      beat: this.beat,
      phase: this.time % this.periodMs,
      selected: [...this.selected],
    };
  }
}
