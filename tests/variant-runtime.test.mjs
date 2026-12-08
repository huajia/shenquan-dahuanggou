import test from "node:test";
import assert from "node:assert/strict";
import { ResourcePipeline } from "../src/resource-pipeline.mjs";
import { createLoadingState } from "../src/loading-state.mjs";
import { createLatestTask } from "../src/latest-task.mjs";
import { FrameHost } from "../src/frame-host.mjs";
test("queue promotion preserves registration order, runs each task once and releases every slot", async () => {
  const p = new ResourcePipeline({ concurrency: 3, backgroundConcurrency: 1 }),
    started = [];
  for (let i = 0; i < 50; i++)
    p.define(i, () => {
      started.push(i);
      return i;
    });
  const ids = Array.from({ length: 50 }, (_, i) => 49 - i);
  const waits = ids.map((i) => p.ensure(i, { priority: 10 }));
  for (const i of [27, 5, 45]) waits.push(p.ensure(i, { priority: -2 }));
  await Promise.all(waits);
  await flush();
  assert.deepEqual(started, [
    5,
    27,
    45,
    ...ids.reverse().filter((i) => ![5, 27, 45].includes(i)),
  ]);
  assert.equal(p.running, 0);
  assert.equal(p.backgroundRunning, 0);
  p.dispose();
});
const flush = () => new Promise((r) => setImmediate(r));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((r, j) => {
    resolve = r;
    reject = j;
  });
  return { promise, resolve, reject };
};
test("loading has no browser dependency, required sets can change without imposing a page or waiting for decoration", async () => {
  const pipeline = new ResourcePipeline(),
    decoration = deferred(),
    events = [];
  pipeline.define("now", () => 1);
  pipeline.define("later", () => decoration.promise);
  const silent = createLoadingState(pipeline),
    state = createLoadingState(pipeline, {
      required: ["now"],
      render: (s) => events.push(s),
    });
  assert.equal(silent.host, null);
  assert.equal(silent.snapshot().canEnter, true);
  assert.equal(state.snapshot().canEnter, false);
  const bg = pipeline.ensure("later", { priority: 10 });
  await pipeline.ensure("now");
  assert.equal(state.snapshot().canEnter, true);
  assert.equal(state.snapshot().complete, false);
  assert.equal(state.snapshot().playable, false);
  state.require(["later"]);
  assert.equal(state.snapshot().canEnter, false);
  decoration.resolve();
  await bg;
  assert.equal(state.snapshot().canEnter, true);
  state.dispose();
  const count = events.length;
  pipeline.setPlayable();
  await flush();
  assert.equal(events.length, count);
  silent.dispose();
  pipeline.dispose();
});
test("automatic recovery exposes real failure state and releases subscriptions", async () => {
  const pipeline = new ResourcePipeline({ retryDelays: [1] });
  let tries = 0;
  pipeline.define("picture", () => {
    if (!tries++) throw Error("missing");
    return 1;
  });
  let observedFailure = false;
  const state = createLoadingState(pipeline, {
    required: ["picture"],
    render: (s) => {
      if (s.failed.length && !s.canEnter) observedFailure = true;
    },
  });
  await pipeline.ensure("picture");
  assert.equal(observedFailure, true);
  assert.equal(state.snapshot().canEnter, true);
  assert.equal(tries, 2);
  state.dispose();
  assert.equal(pipeline.listeners.size, 0);
  const wait = deferred(),
    other = createLoadingState(pipeline, { onRetry: () => wait.promise }),
    one = other.retry();
  assert.equal(other.snapshot().busy, true);
  await other.retry();
  wait.reject(Error("retry refused"));
  await assert.rejects(one, /refused/);
  assert.equal(other.snapshot().busy, false);
  assert.equal(other.snapshot().error, "retry refused");
  other.dispose();
  pipeline.dispose();
});
test("a burst of 100 resource requests coalesces notification and cached snapshots cannot be mutated by a view", async () => {
  let views = 0;
  const pipeline = new ResourcePipeline({ onChange: () => views++ }),
    block = deferred(),
    waits = [];
  for (let i = 0; i < 100; i++) {
    pipeline.define("item" + i, () => block.promise);
    waits.push(pipeline.ensure("item" + i));
  }
  assert.equal(views, 0);
  assert.equal(pipeline.summary().total, 100);
  assert.equal(pipeline.summary().active, 100);
  assert.equal(pipeline.metrics.snapshotBuilds, 0);
  const before = pipeline.snapshot();
  assert.equal(before, pipeline.snapshot());
  assert.throws(() => (before.entries[0].status = "ready"));
  await flush();
  assert.ok(views <= 2);
  assert.equal(pipeline.running, 4);
  block.resolve();
  await Promise.all(waits);
  await flush();
  assert.equal(pipeline.summary().ready, 100);
  assert.ok(pipeline.metrics.notifications < 100);
  assert.ok(pipeline.metrics.snapshotBuilds < 100);
  pipeline.dispose();
  assert.equal(pipeline.snapshot().total, 0);
});
test("disposing active resources leaves an empty summary even when an ignored abort completes late", async () => {
  const p = new ResourcePipeline(),
    late = deferred();
  p.define("late", () => late.promise);
  const done = p.ensure("late");
  await flush();
  p.dispose();
  await assert.rejects(done);
  late.resolve();
  await flush();
  assert.equal(p.summary().total, 0);
  assert.equal(p.snapshot().failed.length, 0);
});
test("automatic recovery owns its new abort controller and disposal stops the pending attempt", async () => {
  const p = new ResourcePipeline({ retryDelays: [0] });
  let attempts = 0,
    secondSignal;
  p.define("picture", ({ signal }) => {
    if (++attempts === 1) throw Error("first failed");
    secondSignal = signal;
    return new Promise(() => {});
  });
  const done = p.ensure("picture");
  for (let i = 0; i < 100 && !secondSignal; i++)
    await new Promise((resolve) => setTimeout(resolve, 1));
  assert.equal(attempts, 2);
  assert.ok(secondSignal);
  assert.equal(secondSignal.aborted, false);
  p.dispose();
  await assert.rejects(done);
  assert.equal(secondSignal.aborted, true);
});
test("idle host polls slowly, invalidation wakes immediately, and stop cancels both scheduling channels", () => {
  let serial = 0,
    covered = true;
  const frames = new Map(),
    timers = new Map(),
    delays = [];
  const host = new FrameHost({
    request: (fn) => {
      const id = ++serial;
      frames.set(id, fn);
      return id;
    },
    cancel: (id) => frames.delete(id),
    timer: (fn, ms) => {
      const id = ++serial;
      timers.set(id, fn);
      delays.push(ms);
      return id;
    },
    clearTimer: (id) => timers.delete(id),
    policy: () => ({ covered, animated: !covered, idleMs: 250 }),
  });
  const tick = () => {
    const [id, fn] = frames.entries().next().value;
    frames.delete(id);
    fn(100);
  };
  host.start();
  tick();
  assert.equal(frames.size, 0);
  assert.equal(timers.size, 1);
  assert.deepEqual(delays, [250]);
  assert.equal(host.snapshot().draws, 0);
  covered = false;
  host.invalidate();
  assert.equal(timers.size, 0);
  assert.equal(frames.size, 1);
  tick();
  assert.equal(host.snapshot().draws, 1);
  assert.equal(frames.size, 1);
  covered = true;
  tick();
  assert.equal(timers.size, 1);
  host.stop();
  assert.equal(timers.size, 0);
  assert.equal(frames.size, 0);
  host.start();
  assert.equal(frames.size, 1);
  host.dispose();
  assert.equal(frames.size, 0);
});
test("late AI or scene calculations cannot publish after replacement, cancellation or disposal, even without cooperation", async () => {
  const scope = createLatestTask(),
    old = deferred(),
    values = [],
    one = scope.run(
      () => old.promise,
      (v) => values.push(v),
    );
  await flush();
  const two = scope.run(
    async () => 2,
    (v) => values.push(v),
  );
  assert.deepEqual(await one, { committed: false });
  assert.deepEqual(await two, { committed: true });
  old.resolve(1);
  await flush();
  assert.deepEqual(values, [2]);
  const stuck = scope.run(
    () => new Promise(() => {}),
    (v) => values.push(v),
  );
  scope.dispose();
  assert.deepEqual(await stuck, { committed: false });
  await assert.rejects(
    scope.run(
      () => 3,
      () => {},
    ),
    { name: "AbortError" },
  );
  const live = createLatestTask();
  await assert.rejects(
    live.run(
      () => {
        throw Error("actual fault");
      },
      () => {},
    ),
    /actual fault/,
  );
  assert.deepEqual(
    await live.run(
      () => 4,
      (v) => values.push(v),
    ),
    { committed: true },
  );
  assert.deepEqual(values, [2, 4]);
  live.dispose();
});
