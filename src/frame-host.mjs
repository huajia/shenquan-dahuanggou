// One owner of presentation scheduling. Update and draw failures cannot cancel
// the next frame or start a second loop. Paused/static views draw on invalidation.
export class FrameHost {
  constructor({
    update = () => {},
    draw = () => {},
    policy = () => ({ fps: 60, animated: true }),
    request = (fn) => requestAnimationFrame(fn),
    cancel = (id) => cancelAnimationFrame(id),
    onError = () => {},
    timer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (id) => clearTimeout(id),
  } = {}) {
    Object.assign(this, {
      update,
      draw,
      policy,
      request,
      cancel,
      onError,
      timer,
      clearTimer,
    });
    this.id = null;
    this.idleTimer = null;
    this.running = false;
    this.closed = false;
    this.dirty = true;
    this.lastDraw = null;
    this.faults = new Map();
    this.counts = { updates: 0, draws: 0, skipped: 0, errors: 0 };
    this.frame = (time) => this.step(time);
  }
  report(phase, error) {
    this.counts.errors++;
    const key = phase + ":" + String(error?.message ?? error),
      record = this.faults.get(key);
    if (record) record.count++;
    else {
      if (this.faults.size >= 16)
        this.faults.delete(this.faults.keys().next().value);
      this.faults.set(key, {
        phase,
        message: String(error?.stack ?? error),
        count: 1,
      });
      try {
        this.onError(phase, error);
      } catch {}
    }
  }
  step(time) {
    let delay = 0;
    this.id = null;
    if (!this.running || this.closed) return;
    try {
      try {
        this.update(time);
        this.counts.updates++;
      } catch (e) {
        this.report("update", e);
      }
      const {
        fps = 60,
        animated = true,
        covered = false,
        idleMs = 0,
      } = this.policy();
      delay =
        (!animated || covered) && Number.isFinite(idleMs)
          ? Math.max(0, idleMs)
          : 0;
      if (this.wasCovered && !covered) this.dirty = true;
      this.wasCovered = covered;
      const due =
        this.lastDraw === null ||
        this.dirty ||
        (animated && time - this.lastDraw >= 1000 / Math.max(1, fps) - 0.5);
      if (!covered && due) {
        this.dirty = false;
        this.lastDraw = time;
        try {
          this.draw(time);
          this.counts.draws++;
        } catch (e) {
          this.dirty = true;
          this.report("draw", e);
        }
      } else this.counts.skipped++;
    } catch (e) {
      this.report("policy", e);
    } finally {
      if (this.running && !this.closed && this.id === null) {
        if (delay > 0)
          this.idleTimer = this.timer(() => {
            this.idleTimer = null;
            if (this.running && !this.closed)
              this.id = this.request(this.frame);
          }, delay);
        else this.id = this.request(this.frame);
      }
    }
  }
  invalidate() {
    this.dirty = true;
    if (this.idleTimer !== null) {
      this.clearTimer(this.idleTimer);
      this.idleTimer = null;
      if (this.running && !this.closed && this.id === null)
        this.id = this.request(this.frame);
    }
  }
  start() {
    if (this.closed || this.running) return;
    this.running = true;
    this.lastDraw = null;
    this.invalidate();
    this.id = this.request(this.frame);
  }
  stop() {
    this.running = false;
    if (this.idleTimer !== null) this.clearTimer(this.idleTimer);
    this.idleTimer = null;
    if (this.id !== null) this.cancel(this.id);
    this.id = null;
    this.lastDraw = null;
  }
  snapshot() {
    return {
      ...this.counts,
      running: this.running,
      faults: [...this.faults.values()].map((f) => ({ ...f })),
    };
  }
  dispose() {
    this.stop();
    this.closed = true;
  }
}
const states = new WeakMap();
// Unwind nested saves left behind by a failed painter, including its clip.
export function withCanvasState(ctx, draw) {
  let state = states.get(ctx);
  if (!state) {
    state = {
      depth: 0,
      save: ctx.save.bind(ctx),
      restore: ctx.restore.bind(ctx),
    };
    ctx.save = () => {
      state.save();
      state.depth++;
    };
    ctx.restore = () => {
      if (state.depth > 0) {
        state.restore();
        state.depth--;
      }
    };
    states.set(ctx, state);
  }
  const depth = state.depth;
  ctx.save();
  try {
    return draw();
  } finally {
    while (state.depth > depth) ctx.restore();
  }
}
