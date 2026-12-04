// Only resource preparation runs ahead. A queued scene must not own input, timers
// or sensor streams before the previous scene has been released.
export class RoundBuffer {
  constructor({ source, prepare = async () => {}, lookahead = 2 }) {
    this.source = source;
    this.prepare = prepare;
    this.capacity = Math.max(1, Math.min(3, lookahead));
    this.controller = new AbortController();
    this.queue = [];
    this.ended = false;
    this.disposed = false;
    this.stats = { requested: 0, ready: 0, failed: 0, consumed: 0 };
    this.fill();
  }
  fill() {
    while (!this.disposed && !this.ended && this.queue.length < this.capacity) {
      const entry = this.source();
      if (!entry) {
        this.ended = true;
        break;
      }
      const slot = { entry, status: "loading" };
      this.stats.requested++;
      slot.promise = Promise.resolve()
        .then(() => this.prepare(entry, { signal: this.controller.signal }))
        .then(
          () => {
            slot.status = "ready";
            this.stats.ready++;
            return slot;
          },
          (error) => {
            slot.status = "failed";
            slot.error = error;
            this.stats.failed++;
            return slot;
          },
        );
      this.queue.push(slot);
    }
  }
  async take() {
    if (this.disposed) throw Error("互动队列已关闭");
    this.fill();
    const slot = this.queue[0];
    if (!slot) return null;
    await slot.promise;
    if (this.disposed) throw Error("互动队列已关闭");
    this.queue.shift();
    this.stats.consumed++;
    this.fill();
    return slot;
  }
  snapshot() {
    return {
      ...this.stats,
      capacity: this.capacity,
      ended: this.ended,
      queued: this.queue.map((s) => ({
        template: s.entry.template,
        variant: s.entry.variant,
        status: s.status,
      })),
    };
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.controller.abort();
    this.queue.length = 0;
  }
}
