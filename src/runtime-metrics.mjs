const quantile = (a, q) =>
  a.length ? a[Math.min(a.length - 1, Math.floor((a.length - 1) * q))] : 0;
// Bounded in-memory diagnostics, exported only after the player asks.
export class RuntimeMetrics {
  constructor() {
    this.samples = [];
    this.frames = 0;
    this.backgroundFrames = 0;
    this.hiddenTransitions = 0;
    this.counts = {
      queued: 0,
      drawn: 0,
      culled: 0,
      polygons: 0,
      culledPolygons: 0,
    };
    this.asset = { attempts: 0, failedAttempts: 0, failedAssets: 0 };
    this.maxScope = 0;
    this.previous = 0;
  }
  hidden() {
    this.hiddenTransitions++;
    this.previous = 0;
  }
  frame({
    now,
    cpuMs,
    hidden = false,
    render = {},
    scopeSize = 0,
    state = "other",
  }) {
    this.frames++;
    if (hidden) this.backgroundFrames++;
    const gap =
      this.previous && this.lastState === state ? now - this.previous : 0;
    this.previous = now;
    this.lastState = state;
    this.samples.push({ cpu: cpuMs, gap, state });
    if (this.samples.length > 900) this.samples.shift();
    for (const k of Object.keys(this.counts)) this.counts[k] += render[k] || 0;
    this.maxScope = Math.max(this.maxScope, scopeSize);
  }
  snapshot() {
    const cpu = this.samples.map((x) => x.cpu).sort((a, b) => a - b),
      gaps = this.samples
        .map((x) => x.gap)
        .filter((x) => x > 0)
        .sort((a, b) => a - b),
      round = (x) => Math.round(x * 100) / 100,
      states = {};
    for (const name of [
      "home",
      "intro",
      "active",
      "feedback",
      "paused",
      "result",
    ]) {
      const rows = this.samples.filter((x) => x.state === name),
        cost = rows.map((x) => x.cpu).sort((a, b) => a - b),
        interval = rows
          .map((x) => x.gap)
          .filter((x) => x > 0)
          .sort((a, b) => a - b);
      if (rows.length)
        states[name] = {
          samples: rows.length,
          cpuP95: round(quantile(cost, 0.95)),
          intervalP95: round(quantile(interval, 0.95)),
        };
    }
    return {
      contextLosses: this.contextLosses || 0,
      frames: this.frames,
      backgroundFrames: this.backgroundFrames,
      hiddenTransitions: this.hiddenTransitions,
      sampleCount: this.samples.length,
      cpuMs: {
        p50: round(quantile(cpu, 0.5)),
        p95: round(quantile(cpu, 0.95)),
        max: round(cpu.at(-1) || 0),
      },
      frameIntervalMs: {
        p50: round(quantile(gaps, 0.5)),
        p95: round(quantile(gaps, 0.95)),
        max: round(gaps.at(-1) || 0),
      },
      states,
      render: { ...this.counts },
      assets: { ...this.asset },
      maxScope: this.maxScope,
    };
  }
}
