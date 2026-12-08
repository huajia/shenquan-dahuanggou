// Host-fed rendered-frame observations only. No timer, RAF, resize or gameplay mutation.
const defaults = [
  { id: "economy", detail: 0.35 },
  { id: "balanced", detail: 0.65 },
  { id: "full", detail: 1 },
];
export class AdaptiveQuality {
  constructor({
    levels = defaults,
    initialLevel,
    windowMs = 1200,
    minSamples = 12,
    downCooldownMs = 2500,
    upCooldownMs = 7000,
    recoveryWindows = 3,
    smoothingMs = 350,
    maxGapMs = 1000,
  } = {}) {
    if (
      !Array.isArray(levels) ||
      levels.length < 2 ||
      levels.some(
        (v, i) =>
          !v ||
          typeof v.id !== "string" ||
          !v.id ||
          !Number.isFinite(v.detail) ||
          v.detail <= 0 ||
          (i && v.detail <= levels[i - 1].detail),
      ) ||
      new Set(levels.map((v) => v.id)).size !== levels.length
    )
      throw Error("Invalid quality levels");
    if (
      ![windowMs, smoothingMs, maxGapMs].every(
        (v) => Number.isFinite(v) && v > 0,
      ) ||
      !Number.isInteger(minSamples) ||
      minSamples < 2 ||
      minSamples > 240 ||
      !Number.isInteger(recoveryWindows) ||
      recoveryWindows < 1 ||
      ![downCooldownMs, upCooldownMs].every((v) => Number.isFinite(v) && v >= 0)
    )
      throw Error("Invalid quality observation budget");
    Object.assign(this, {
      levels: levels.map((v) => ({ ...v })),
      windowMs,
      minSamples,
      downCooldownMs,
      upCooldownMs,
      recoveryWindows,
      smoothingMs,
      maxGapMs,
    });
    this.level =
      initialLevel === undefined
        ? levels.length - 1
        : levels.findIndex((v) => v.id === initialLevel);
    if (this.level < 0) throw Error("Unknown initial quality level");
    this.detail = levels[this.level].detail;
    this.mode = "auto";
    this.changes = 0;
    this.reason = "initial";
    this.cooldownUntil = 0;
    this.resetSampling();
  }
  resetSampling() {
    this.previous = null;
    this.windowStart = null;
    this.count = 0;
    this.cursor = 0;
    this.intervals ??= new Float64Array(240);
    this.costs ??= new Float64Array(240);
    this.goodWindows = 0;
    this.targetFps = null;
  }
  setMode(mode) {
    if (mode !== "auto" && !this.levels.some((v) => v.id === mode))
      throw Error("Unknown quality mode");
    this.mode = mode;
    this.resetSampling();
    if (mode !== "auto")
      this.change(
        this.levels.findIndex((v) => v.id === mode),
        "manual",
      );
    return this.snapshot();
  }
  change(level, reason) {
    if (level === this.level) return;
    this.level = level;
    this.changes++;
    this.reason = reason;
  }
  observe({ now, cpuMs, active = true, targetFps = 60 } = {}) {
    if (
      !Number.isFinite(now) ||
      !Number.isFinite(cpuMs) ||
      cpuMs < 0 ||
      !Number.isFinite(targetFps) ||
      targetFps <= 0
    )
      throw Error("Invalid rendered frame sample");
    if (!active) {
      this.resetSampling();
      return this.snapshot();
    }
    const gap = this.previous === null ? 0 : now - this.previous;
    if (this.targetFps !== targetFps || gap <= 0 || gap > this.maxGapMs) {
      if (gap < 0) this.cooldownUntil = 0;
      this.resetSampling();
      this.previous = now;
      this.windowStart = now;
      this.targetFps = targetFps;
      return this.snapshot();
    }
    this.previous = now;
    this.detail +=
      (this.levels[this.level].detail - this.detail) *
      (1 - Math.exp(-gap / this.smoothingMs));
    if (this.mode !== "auto") return this.snapshot();
    this.intervals[this.cursor] = gap;
    this.costs[this.cursor] = cpuMs;
    this.cursor = (this.cursor + 1) % 240;
    this.count = Math.min(240, this.count + 1);
    if (
      now - this.windowStart >= this.windowMs &&
      this.count >= this.minSamples
    ) {
      const rank = Math.floor((this.count - 1) * 0.9),
        interval = [...this.intervals.subarray(0, this.count)].sort(
          (a, b) => a - b,
        )[rank],
        cost = [...this.costs.subarray(0, this.count)].sort((a, b) => a - b)[
          rank
        ],
        budget = 1000 / targetFps;
      this.lastWindow = {
        samples: this.count,
        intervalP90: interval,
        cpuP90: cost,
        targetFps,
      };
      this.windowStart = now;
      this.count = 0;
      this.cursor = 0;
      if (now >= this.cooldownUntil) {
        if (interval > budget * 1.4 || cost > budget * 0.85) {
          this.goodWindows = 0;
          if (this.level > 0) {
            this.change(this.level - 1, "over-budget");
            this.cooldownUntil = now + this.downCooldownMs;
          }
        } else if (interval <= budget * 1.12 && cost < budget * 0.55) {
          if (
            ++this.goodWindows >= this.recoveryWindows &&
            this.level < this.levels.length - 1
          ) {
            this.change(this.level + 1, "recovered");
            this.cooldownUntil = now + this.upCooldownMs;
            this.goodWindows = 0;
          }
        } else this.goodWindows = 0;
      } else this.goodWindows = 0;
    }
    return this.snapshot();
  }
  snapshot() {
    return {
      mode: this.mode,
      level: this.level,
      id: this.levels[this.level].id,
      detail: this.detail,
      targetDetail: this.levels[this.level].detail,
      changes: this.changes,
      reason: this.reason,
      lastWindow: this.lastWindow ? { ...this.lastWindow } : null,
    };
  }
}
