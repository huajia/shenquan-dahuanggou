// Small synchronous steps, separated by real tasks. No animation loop or native threads.
// A single step must itself be bounded; the time budget cannot preempt JavaScript.
export function runCooperativeSteps(
  iterator,
  {
    signal,
    budgetMs = 4,
    maxSteps = 32,
    document = globalThis.document,
    now = () => performance.now(),
  } = {},
) {
  if (
    !iterator ||
    typeof iterator.next !== "function" ||
    !Number.isFinite(budgetMs) ||
    budgetMs <= 0 ||
    !Number.isInteger(maxSteps) ||
    maxSteps < 1
  )
    throw Error("Invalid cooperative steps");
  return new Promise((resolve, reject) => {
    let timer = null,
      ended = false;
    function finish(error) {
      if (ended) return;
      ended = true;
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      document?.removeEventListener("visibilitychange", visibility);
      if (error)
        try {
          iterator.return?.();
        } catch {}
      error ? reject(error) : resolve();
    }
    function cancel() {
      finish(
        signal?.reason ?? new DOMException("Preparation stopped", "AbortError"),
      );
    }
    function schedule() {
      if (!ended && timer === null && !document?.hidden)
        timer = setTimeout(pump, 0);
    }
    function visibility() {
      if (document.hidden) {
        if (timer !== null) clearTimeout(timer);
        timer = null;
      } else schedule();
    }
    function pump() {
      timer = null;
      if (ended || document?.hidden) return;
      const start = now();
      try {
        for (let count = 0; count < maxSteps; count++) {
          if (signal?.aborted) {
            cancel();
            return;
          }
          if (iterator.next().done) {
            finish();
            return;
          }
          if (now() - start >= budgetMs) break;
        }
      } catch (error) {
        finish(error);
        return;
      }
      schedule();
    }
    if (signal?.aborted) {
      cancel();
      return;
    }
    signal?.addEventListener("abort", cancel, { once: true });
    document?.addEventListener("visibilitychange", visibility);
    schedule();
  });
}
