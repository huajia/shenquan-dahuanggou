// No DOM, stylesheet, copy, timer or mandatory page sequence.
export function createLoadingState(
  pipeline,
  {
    required = [],
    render = () => {},
    onRetry = () => pipeline.retryFailed(),
  } = {},
) {
  let ids = new Set(required),
    latest = pipeline.snapshot(),
    closed = false,
    busy = false,
    error = null;
  function snapshot() {
    latest = pipeline.snapshot();
    let requiredReady = 0;
    if (ids.size) {
      for (const entry of latest.entries)
        if (entry.status === "ready" && ids.has(entry.id)) requiredReady++;
    }
    return {
      ...latest,
      required: [...ids],
      requiredReady,
      canEnter: requiredReady === ids.size,
      busy,
      error,
    };
  }
  function publish() {
    if (!closed) render(snapshot());
  }
  const off = pipeline.subscribe((state) => {
    latest = state;
    publish();
  });
  return {
    host: null,
    snapshot,
    require(next) {
      if (closed) return;
      ids = new Set(next);
      latest = pipeline.snapshot();
      publish();
    },
    async retry() {
      if (closed || busy) return;
      busy = true;
      error = null;
      publish();
      try {
        return await onRetry();
      } catch (e) {
        error = String(e?.message ?? e);
        throw e;
      } finally {
        busy = false;
        latest = pipeline.snapshot();
        publish();
      }
    },
    dispose() {
      closed = true;
      off();
    },
  };
}
