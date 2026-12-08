// Only wrap repeatable resource reads, never ads, permission prompts or rewards.
export const resourceRetryDelays = Object.freeze([
  1000, 2000, 4000, 8000, 16000, 30000, 60000,
]);
const stopped = (signal) =>
  signal?.reason ?? new DOMException("Resource recovery stopped", "AbortError");

// No render loop or polling while offline/hidden. Reconnection wakes recovery.
export function waitForResourceRetry(
  ms,
  { signal, environment = globalThis, document = environment.document } = {},
) {
  return new Promise((resolve, reject) => {
    let timer = null,
      done = false;
    const blocked = () =>
      environment.navigator?.onLine === false || document?.hidden === true;
    function finish(error) {
      if (done) return;
      done = true;
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      environment.removeEventListener?.("online", wake);
      environment.removeEventListener?.("offline", pause);
      document?.removeEventListener?.("visibilitychange", visible);
      error ? reject(error) : resolve();
    }
    function cancel() {
      finish(stopped(signal));
    }
    function pause() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    }
    function wake() {
      if (!blocked()) finish();
    }
    function visible() {
      if (blocked()) pause();
      else wake();
    }
    if (signal?.aborted) {
      cancel();
      return;
    }
    signal?.addEventListener("abort", cancel, { once: true });
    environment.addEventListener?.("online", wake);
    environment.addEventListener?.("offline", pause);
    document?.addEventListener?.("visibilitychange", visible);
    if (!blocked()) timer = setTimeout(() => finish(), Math.max(0, ms));
  });
}

export async function retryResource(
  read,
  {
    signal,
    delays = resourceRetryDelays,
    onFailure = () => {},
    environment = globalThis,
    document = environment.document,
  } = {},
) {
  let failures = 0;
  for (;;) {
    if (signal?.aborted) throw stopped(signal);
    if (environment.navigator?.onLine === false || document?.hidden === true)
      await waitForResourceRetry(0, { signal, environment, document });
    try {
      return await read({ signal, attempt: failures + 1 });
    } catch (error) {
      if (signal?.aborted) throw stopped(signal);
      failures++;
      try {
        onFailure(error, failures);
      } catch {}
      await waitForResourceRetry(
        delays[Math.min(failures - 1, delays.length - 1)] ?? 60000,
        { signal, environment, document },
      );
    }
  }
}
