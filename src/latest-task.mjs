// Opt-in scope for scene-owned asynchronous calculations. Inject only the
// observation a worker is allowed to see, never the whole private state.
const stopped = () => new DOMException("Task superseded", "AbortError");
function wait(work, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? stopped());
    signal.addEventListener("abort", abort, { once: true });
    Promise.resolve()
      .then(() => {
        if (signal.aborted) throw signal.reason;
        return work({ signal });
      })
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}
export function createLatestTask() {
  let generation = 0,
    controller = null,
    closed = false;
  function cancel() {
    generation++;
    controller?.abort(stopped());
    controller = null;
  }
  return {
    cancel,
    async run(work, commit) {
      if (closed) throw stopped();
      cancel();
      const own = (controller = new AbortController()),
        version = generation;
      try {
        const value = await wait(work, own.signal);
        if (closed || own.signal.aborted || version !== generation)
          return { committed: false };
        commit(value);
        return { committed: true };
      } catch (error) {
        if (closed || own.signal.aborted || version !== generation)
          return { committed: false };
        throw error;
      } finally {
        if (controller === own) controller = null;
      }
    },
    dispose() {
      closed = true;
      cancel();
    },
  };
}
