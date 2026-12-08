import { ResourcePipeline } from "./resource-pipeline.mjs";
import { resolveAssetURL } from "./asset-revisions.mjs";

// A classic entry publishes factories through its own script element, never a global registry.
export function publishClassicModule(value, document = globalThis.document) {
  const script = document?.currentScript;
  return typeof script?.acceptModule === "function"
    ? script.acceptModule(value)
    : false;
}

// Entries must be side-effect-free until their exported factory is called.
// Resource retries may re-evaluate an entry after timeout. Native actions never belong here.
export function createClassicModule({
  url,
  document = globalThis.document,
  timeoutMs = 15000,
  autoRetry = true,
  retryDelays,
} = {}) {
  if (
    typeof url !== "string" ||
    !url ||
    !document?.createElement ||
    !Number.isFinite(timeoutMs) ||
    timeoutMs <= 0
  )
    throw Error("Invalid classic module");
  const pipeline = new ResourcePipeline({ autoRetry, retryDelays }),
    id = "entry";
  let closed = false;
  pipeline.define(
    id,
    ({ signal }) =>
      new Promise((resolve, reject) => {
        const script = document.createElement("script");
        let ended = false,
          timer,
          value,
          published = false;
        const finish = (error) => {
          if (ended) return;
          ended = true;
          clearTimeout(timer);
          signal.removeEventListener("abort", abort);
          script.onload = script.onerror = null;
          delete script.acceptModule;
          script.remove();
          error ? reject(error) : resolve(value);
        };
        const abort = () =>
          finish(
            signal.reason ?? new DOMException("Module stopped", "AbortError"),
          );
        script.acceptModule = (exports) => {
          if (
            ended ||
            closed ||
            signal.aborted ||
            !exports ||
            typeof exports !== "object" ||
            published
          )
            return false;
          value = exports;
          published = true;
          return true;
        };
        script.async = true;
        script.onload = () =>
          finish(published ? null : Error("Module did not publish exports"));
        script.onerror = () => finish(Error("Module request failed"));
        if (signal.aborted) {
          abort();
          return;
        }
        signal.addEventListener("abort", abort, { once: true });
        timer = setTimeout(
          () => finish(Error("Module request timed out")),
          timeoutMs,
        );
        try {
          script.src = resolveAssetURL(url);
          (document.head ?? document.documentElement).append(script);
        } catch (error) {
          finish(error);
        }
      }),
  );
  return {
    load(options) {
      return pipeline.ensure(id, { ...options, retry: true });
    },
    snapshot: () => pipeline.snapshot(),
    dispose() {
      if (closed) return;
      closed = true;
      pipeline.dispose();
    },
  };
}
