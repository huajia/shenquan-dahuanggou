import {
  resourceRetryDelays,
  waitForResourceRetry,
} from "./resource-recovery.mjs";
const abortError = () => new DOMException("Loading stopped", "AbortError");
function callerWait(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason ?? abortError());
  return new Promise((resolve, reject) => {
    const cancel = () => {
      signal.removeEventListener("abort", cancel);
      reject(signal.reason ?? abortError());
    };
    signal.addEventListener("abort", cancel, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener("abort", cancel);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", cancel);
        reject(e);
      },
    );
  });
}
// A foreground slot stays free while decorative/background work is running.
// Byte progress is reported only by a loader that actually measures bytes.
// A smaller priority wins. Equal priorities keep registration order even after promotion.
function precedes(a, b) {
  return (
    a.priority < b.priority || (a.priority === b.priority && a.order < b.order)
  );
}
export class ResourcePipeline {
  constructor({
    concurrency = 4,
    backgroundConcurrency = 2,
    onChange,
    autoRetry = true,
    retryDelays = resourceRetryDelays,
    environment = globalThis,
  } = {}) {
    if (
      !Number.isInteger(concurrency) ||
      concurrency < 2 ||
      !Number.isInteger(backgroundConcurrency) ||
      backgroundConcurrency < 1 ||
      backgroundConcurrency >= concurrency
    )
      throw Error("Invalid resource concurrency");
    Object.assign(this, {
      concurrency,
      backgroundConcurrency,
      autoRetry,
      retryDelays,
      environment,
    });
    this.tasks = new Map();
    this.queue = [];
    this.listeners = new Set(onChange ? [onChange] : []);
    this.running = 0;
    this.backgroundRunning = 0;
    this.closed = false;
    this.playable = false;
    this.scheduled = false;
    this.notificationPending = false;
    this.cached = null;
    this.totals = { total: 0, ready: 0, active: 0 };
    this.failed = new Set();
    this.metrics = { notifications: 0, snapshotBuilds: 0 };
  }
  define(id, run) {
    if (this.closed) throw Error("Resource pipeline disposed");
    if (!this.tasks.has(id))
      this.tasks.set(id, {
        id,
        run,
        order: this.tasks.size,
        queueIndex: -1,
        status: "idle",
        priority: 10,
        attempts: 0,
        failures: 0,
        value: null,
        promise: null,
        error: null,
      });
    return id;
  }
  subscribe(fn) {
    this.listeners.add(fn);
    fn(this.snapshot());
    return () => this.listeners.delete(fn);
  }
  transition(t, status) {
    if (this.closed) return;
    const count = (s, n) => {
      if (s !== "idle") this.totals.total += n;
      if (s === "ready") this.totals.ready += n;
      if (s === "queued" || s === "loading") this.totals.active += n;
    };
    count(t.status, -1);
    count(status, 1);
    this.failed.delete(t.id);
    if (status === "failed") this.failed.add(t.id);
    t.status = status;
    this.cached = null;
  }
  emit() {
    this.cached = null;
    if (this.closed || this.notificationPending) return;
    this.notificationPending = true;
    queueMicrotask(() => {
      this.notificationPending = false;
      if (this.closed || !this.listeners.size) return;
      const state = this.snapshot();
      this.metrics.notifications++;
      for (const fn of this.listeners)
        try {
          fn(state);
        } catch {}
    });
  }
  setPlayable(value = true) {
    if (this.playable !== !!value) {
      this.playable = !!value;
      this.emit();
    }
  }
  setConcurrency({
    concurrency = this.concurrency,
    backgroundConcurrency = this.backgroundConcurrency,
  } = {}) {
    if (
      !Number.isInteger(concurrency) ||
      concurrency < 2 ||
      !Number.isInteger(backgroundConcurrency) ||
      backgroundConcurrency < 1 ||
      backgroundConcurrency >= concurrency
    )
      throw Error("Invalid resource concurrency");
    this.concurrency = concurrency;
    this.backgroundConcurrency = backgroundConcurrency;
    this.emit();
    this.schedule();
  }
  ensure(id, { priority = 0, signal, retry = false } = {}) {
    if (this.closed) return Promise.reject(abortError());
    if (signal?.aborted) return Promise.reject(signal.reason ?? abortError());
    const t = this.tasks.get(id);
    if (!t) return Promise.reject(Error("Unknown resource: " + id));
    if (t.status === "ready")
      return callerWait(Promise.resolve(t.value), signal);
    if (t.recovery) {
      const promoted = priority < t.priority;
      t.priority = Math.min(priority, t.priority);
      if (promoted && priority < 10) {
        t.recovery.abort();
        t.recovery = null;
        this.recover(t, 0);
        this.emit();
      }
      return callerWait(t.promise, signal);
    }
    if (t.status === "loading") {
      if (priority < t.priority) {
        t.priority = priority;
        if (priority < 10 && t.slot?.background) {
          t.slot.background = false;
          this.backgroundRunning--;
          this.schedule();
        }
        this.emit();
      }
      return callerWait(t.promise, signal);
    }
    if (t.status === "failed" && !retry)
      return callerWait(Promise.reject(t.error), signal);
    if (!t.promise || t.status === "failed") {
      this.transition(t, "queued");
      t.error = null;
      t.priority = priority;
      t.promise = new Promise((resolve, reject) => {
        t.resolve = resolve;
        t.reject = reject;
      });
      this.promote(t, this.queue.length);
    } else if (t.status === "queued" && priority < t.priority) {
      t.priority = priority;
      this.promote(t, t.queueIndex);
    } else return callerWait(t.promise, signal);
    this.emit();
    this.schedule();
    return callerWait(t.promise, signal);
  }
  promote(task, index) {
    while (index > 0) {
      const parent = (index - 1) >>> 1,
        other = this.queue[parent];
      if (!precedes(task, other)) break;
      this.queue[index] = other;
      other.queueIndex = index;
      index = parent;
    }
    this.queue[index] = task;
    task.queueIndex = index;
  }
  takeNext() {
    const queue = this.queue,
      first = queue[0];
    if (
      !first ||
      (first.priority >= 10 &&
        this.backgroundRunning >= this.backgroundConcurrency)
    )
      return null;
    return this.removeQueued(0);
  }
  removeQueued(index) {
    const queue = this.queue,
      task = queue[index],
      last = queue.pop();
    task.queueIndex = -1;
    if (index < queue.length) {
      if (index > 0 && precedes(last, queue[(index - 1) >>> 1])) {
        this.promote(last, index);
        return task;
      }
      while (2 * index + 1 < queue.length) {
        let child = 2 * index + 1;
        if (
          child + 1 < queue.length &&
          precedes(queue[child + 1], queue[child])
        )
          child++;
        if (!precedes(queue[child], last)) break;
        queue[index] = queue[child];
        queue[index].queueIndex = index;
        index = child;
      }
      queue[index] = last;
      last.queueIndex = index;
    }
    return task;
  }
  cancel(id) {
    const task = this.tasks.get(id);
    if (
      this.closed ||
      !task ||
      (!["queued", "loading"].includes(task.status) && !task.recovery)
    )
      return false;
    if (task.status === "queued") this.removeQueued(task.queueIndex);
    const controller = task.controller;
    task.controller = null;
    controller?.abort();
    task.recovery?.abort();
    task.recovery = null;
    task.failures = 0;
    task.reject(abortError());
    task.promise = null;
    task.resolve = null;
    task.reject = null;
    this.transition(task, "idle");
    this.emit();
    return true;
  }
  schedule() {
    if (this.scheduled || this.closed) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      this.pump();
    });
  }
  recover(t, delay) {
    const recovery = (t.recovery = new AbortController());
    const ms =
      delay ??
      this.retryDelays[Math.min(t.failures - 1, this.retryDelays.length - 1)] ??
      60000;
    waitForResourceRetry(ms, {
      signal: recovery.signal,
      environment: this.environment,
    }).then(
      () => {
        if (this.closed || t.recovery !== recovery) return;
        t.recovery = null;
        t.error = null;
        this.transition(t, "queued");
        this.promote(t, this.queue.length);
        this.emit();
        this.schedule();
      },
      () => {},
    );
  }
  pump() {
    while (!this.closed && this.running < this.concurrency) {
      const t = this.takeNext();
      if (!t) break;
      const slot = (t.slot = { background: t.priority >= 10 });
      this.transition(t, "loading");
      t.attempts++;
      const controller = (t.controller = new AbortController());
      this.running++;
      if (slot.background) this.backgroundRunning++;
      this.emit();
      Promise.resolve()
        .then(() => {
          if (this.closed || controller.signal.aborted) throw abortError();
          return t.run({
            signal: controller.signal,
            priority: t.priority,
            attempt: t.attempts,
          });
        })
        .then(
          (value) => {
            if (this.closed || t.controller !== controller) return;
            t.value = value;
            t.failures = 0;
            this.transition(t, "ready");
            t.resolve(value);
          },
          (error) => {
            if (this.closed || t.controller !== controller) return;
            t.error = error;
            t.failures++;
            this.transition(t, "failed");
            if (this.autoRetry) this.recover(t);
            else t.reject(error);
          },
        )
        .finally(() => {
          this.running--;
          if (slot.background) this.backgroundRunning--;
          if (t.slot === slot) t.slot = null;
          if (t.controller === controller) t.controller = null;
          this.emit();
          this.schedule();
        });
    }
  }
  // Only settled values can be released. Active consumers keep their returned value.
  release(id) {
    const task = this.tasks.get(id);
    if (this.closed || task?.status !== "ready") return false;
    task.value = null;
    task.promise = null;
    task.resolve = null;
    task.reject = null;
    this.transition(task, "idle");
    this.emit();
    return true;
  }
  retryFailed() {
    return Promise.allSettled(
      [...this.tasks.values()]
        .filter((t) => t.status === "failed")
        .map((t) => this.ensure(t.id, { priority: t.priority, retry: true })),
    );
  }
  summary() {
    const { total, ready, active } = this.totals;
    return {
      playable: this.playable,
      total,
      ready,
      failed: [...this.failed],
      active,
      complete: total > 0 && ready === total,
      progress: total ? ready / total : 0,
    };
  }
  snapshot() {
    if (this.cached) return this.cached;
    this.metrics.snapshotBuilds++;
    const entries = Object.freeze(
        [...this.tasks.values()]
          .filter((t) => t.status !== "idle")
          .map(({ id, status, priority, attempts, error }) =>
            Object.freeze({
              id,
              status,
              priority,
              attempts,
              error: error ? String(error.message ?? error) : null,
            }),
          ),
      ),
      state = this.summary();
    state.failed = Object.freeze(state.failed);
    return (this.cached = Object.freeze({ ...state, entries }));
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    for (const t of this.tasks.values()) {
      t.controller?.abort();
      t.recovery?.abort();
      if (t.status === "queued" || t.status === "loading" || t.recovery)
        t.reject(abortError());
    }
    this.listeners.clear();
    this.queue.length = 0;
    this.tasks.clear();
    this.failed.clear();
    this.totals = { total: 0, ready: 0, active: 0 };
    this.cached = null;
  }
}
export class PriorityImages {
  constructor(loader, pipeline, { priority = 0 } = {}) {
    Object.assign(this, { loader, pipeline, priority });
  }
  loadImage(url, options = {}) {
    const { signal, priority = this.priority, ...imageOptions } = options,
      id = "image:" + url;
    this.pipeline.define(id, ({ signal }) =>
      this.loader.loadImage(url, { ...imageOptions, signal }),
    );
    return this.pipeline.ensure(id, { priority, signal, retry: true });
  }
}
