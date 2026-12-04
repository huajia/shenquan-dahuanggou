// Caller-driven cues: no timers, implicit catch-up, or drawing-side mutation.
export class CueTrack {
  constructor(cues = [], { maxFrameMs = 100 } = {}) {
    if (!Number.isFinite(maxFrameMs) || maxFrameMs <= 0)
      throw Error("Invalid cue step");
    this.maxFrameMs = maxFrameMs;
    this.time = 0;
    this.closed = false;
    this.consumed = new Set();
    const ids = new Set(),
      ends = new Map();
    this.cues = Object.freeze(
      cues
        .map((c) => {
          const q = { channel: "main", ...c };
          if (
            typeof q.id !== "string" ||
            ids.has(q.id) ||
            !Number.isFinite(q.from) ||
            !Number.isFinite(q.to) ||
            q.from < 0 ||
            q.to <= q.from
          )
            throw Error("Invalid cue");
          ids.add(q.id);
          return q;
        })
        .sort((a, b) => a.from - b.from)
        .map((q) => {
          if ((ends.get(q.channel) ?? 0) > q.from)
            throw Error("Overlapping cue channel");
          ends.set(q.channel, q.to);
          return Object.freeze(q);
        }),
    );
  }
  advance(ms) {
    if (this.closed || !Number.isFinite(ms) || ms <= 0) return;
    this.time += Math.min(this.maxFrameMs, ms);
  }
  active(channel = "main") {
    if (this.closed) return null;
    const c = this.cues.find(
      (c) => c.channel === channel && this.time >= c.from && this.time < c.to,
    );
    return c
      ? {
          ...c,
          progress: (this.time - c.from) / (c.to - c.from),
          consumed: this.consumed.has(c.id),
        }
      : null;
  }
  consume(id) {
    if (
      this.closed ||
      this.consumed.has(id) ||
      !this.cues.some(
        (c) => c.id === id && this.time >= c.from && this.time < c.to,
      )
    )
      return false;
    this.consumed.add(id);
    return true;
  }
  snapshot() {
    return {
      time: this.time,
      closed: this.closed,
      consumed: [...this.consumed],
    };
  }
  dispose() {
    this.closed = true;
  }
}
