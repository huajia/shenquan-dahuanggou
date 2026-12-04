// Each caller owns a lease. Shared work survives one caller cancelling; an
// unclaimed result is destroyed even when its loader ignores cancellation.
export class ResourcePool {
  constructor({
    load,
    destroy = (value) => value?.dispose?.(),
    onError = () => {},
  } = {}) {
    if (typeof load !== "function")
      throw TypeError("A resource loader is required");
    Object.assign(this, { load, destroy, onError });
    this.entries = new Map();
    this.closed = false;
  }
  acquire(key, { signal } = {}) {
    if (this.closed || signal?.aborted)
      throw (
        signal?.reason ??
        new DOMException("Resource acquisition stopped", "AbortError")
      );
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        key,
        refs: 0,
        controller: new AbortController(),
        ready: false,
        retired: false,
      };
      this.entries.set(key, entry);
      entry.promise = Promise.resolve()
        .then(() => {
          if (entry.retired)
            throw new DOMException("Resource released", "AbortError");
          return this.load(key, { signal: entry.controller.signal });
        })
        .then(
          (value) => {
            entry.value = value;
            entry.ready = true;
            if (entry.retired) {
              this.destroyEntry(entry);
              throw new DOMException("Resource released", "AbortError");
            }
            return value;
          },
          (error) => {
            entry.failed = true;
            if (this.entries.get(key) === entry) this.entries.delete(key);
            throw error;
          },
        );
      entry.promise.catch(() => {});
    }
    entry.refs++;
    let active = true,
      rejectReleased;
    const released = new Promise((_, reject) => {
      rejectReleased = reject;
    });
    const release = () => {
      if (!active) return false;
      active = false;
      signal?.removeEventListener("abort", release);
      rejectReleased(
        signal?.reason ?? new DOMException("Lease released", "AbortError"),
      );
      entry.refs--;
      if (!entry.refs) this.retire(entry);
      return true;
    };
    signal?.addEventListener("abort", release, { once: true });
    const ready = Promise.race([entry.promise, released]);
    ready.catch(() => {});
    return {
      ready,
      release,
      get active() {
        return active;
      },
    };
  }
  destroyEntry(entry) {
    if (entry.destroyed || !entry.ready) return;
    entry.destroyed = true;
    try {
      this.destroy(entry.value, entry.key);
    } catch (error) {
      try {
        this.onError(error, entry.key);
      } catch {}
    }
    entry.value = undefined;
  }
  retire(entry) {
    if (entry.retired) return;
    entry.retired = true;
    if (this.entries.get(entry.key) === entry) this.entries.delete(entry.key);
    entry.controller.abort();
    this.destroyEntry(entry);
  }
  snapshot() {
    return [...this.entries.values()].map(({ key, refs, ready }) => ({
      key,
      refs,
      ready,
    }));
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    for (const entry of [...this.entries.values()]) this.retire(entry);
  }
}

export const resourcePoolPlugin = {
  id: "resource-pool",
  apiVersion: 1,
  provides: ["resource-pool"],
  install() {},
  register(registry) {
    registry.provide(this.id, "resource-pool", { ResourcePool });
  },
};
