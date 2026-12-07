import { resolveAssetURL } from "./asset-revisions.mjs";
export class AssetLoadError extends Error {
  constructor(message, { url, attempts, cause } = {}) {
    super(message, { cause });
    this.name = "AssetLoadError";
    this.url = url;
    this.attempts = attempts;
  }
}
const abortError = (signal) =>
  signal?.reason ?? new DOMException("Aborted", "AbortError");
function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const finish = () => {
      signal.removeEventListener("abort", cancel);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    const cancel = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      reject(abortError(signal));
    };
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
  });
}
function waitFor(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const cancel = () => {
      signal.removeEventListener("abort", cancel);
      reject(abortError(signal));
    };
    if (signal.aborted) {
      cancel();
      return;
    }
    signal.addEventListener("abort", cancel, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", cancel);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", cancel);
        reject(error);
      },
    );
  });
}
function retryUrl(url, requestId) {
  if (!requestId || /^(data|blob):/i.test(url)) return url;
  const hash = url.indexOf("#"),
    base = hash < 0 ? url : url.slice(0, hash),
    fragment = hash < 0 ? "" : url.slice(hash);
  return (
    base +
    (base.includes("?") ? "&" : "?") +
    "assetRetry=" +
    requestId +
    fragment
  );
}
export class AssetLoader {
  constructor({
    maxAttempts = 5,
    backoffMs = [250, 500, 1000, 2000],
    timeoutMs = 12000,
    imageFactory = () => new Image(),
    onAttempt = () => {},
  } = {}) {
    this.maxAttempts = maxAttempts;
    this.backoffMs = backoffMs;
    this.timeoutMs = timeoutMs;
    this.imageFactory = imageFactory;
    this.onAttempt = (...a) => {
      try {
        onAttempt(...a);
      } catch {}
    };
    this.cache = new Map();
    this.pending = new Map();
    this.failed = new Set();
    this.controllers = new Set();
    this.closed = false;
    this.retryPrefix =
      Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
    this.retrySequence = 0;
  }
  clear(url) {
    this.cache.delete(url);
  }
  loadImage(url, { signal, crossOrigin, cacheBust = true, fallback } = {}) {
    if (this.closed || signal?.aborted)
      return Promise.reject(abortError(signal));
    let shared = this.cache.has(url)
      ? Promise.resolve(this.cache.get(url))
      : this.pending.get(url);
    if (!shared) {
      const controller = new AbortController();
      this.controllers.add(controller);
      shared = this.retry(url, {
        crossOrigin,
        cacheBust,
        signal: controller.signal,
      })
        .then(
          (image) => {
            if (this.closed) throw abortError();
            this.cache.set(url, image);
            this.failed.delete(url);
            return image;
          },
          (error) => {
            if (!this.closed) this.failed.add(url);
            throw error;
          },
        )
        .finally(() => {
          this.pending.delete(url);
          this.controllers.delete(controller);
        });
      this.pending.set(url, shared);
    }
    return waitFor(shared, signal).catch((error) => {
      if (!signal?.aborted && fallback) return fallback;
      throw error;
    });
  }
  async retry(url, options) {
    let last;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      const fresh = options.cacheBust && (attempt > 1 || this.failed.has(url));
      const requestId = fresh
        ? this.retryPrefix + "-" + ++this.retrySequence
        : null;
      try {
        this.onAttempt("start");
        return await this.once(url, { ...options, requestId });
      } catch (error) {
        last = error;
        this.onAttempt("failure");
        if (options.signal.aborted) throw error;
        if (attempt < this.maxAttempts)
          await delay(
            this.backoffMs[Math.min(attempt - 1, this.backoffMs.length - 1)] ??
              250,
            options.signal,
          );
      }
    }
    this.onAttempt("exhausted");
    throw new AssetLoadError("Asset failed: " + url, {
      url,
      attempts: this.maxAttempts,
      cause: last,
    });
  }
  once(url, { signal, crossOrigin, requestId }) {
    return new Promise((resolve, reject) => {
      const image = this.imageFactory();
      let settled = false,
        timer;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        image.onload = null;
        image.onerror = null;
        if (error) {
          image.removeAttribute?.("src");
          reject(error);
        } else resolve(image);
      };
      const cancel = () => finish(abortError(signal));
      image.decoding = "async";
      if (crossOrigin) image.crossOrigin = crossOrigin;
      image.onload = async () => {
        try {
          if (!image.complete || image.naturalWidth <= 0)
            throw Error("Unusable image");
          if (image.decode) await image.decode();
          if (!image.complete || image.naturalWidth <= 0)
            throw Error("Invalid decoded image");
          finish();
        } catch (error) {
          finish(error);
        }
      };
      image.onerror = () => finish(Error("Image request failed: " + url));
      if (signal.aborted) {
        cancel();
        return;
      }
      signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(
        () => finish(Error("Image timed out: " + url)),
        this.timeoutMs,
      );
      try {
        image.src = retryUrl(resolveAssetURL(url), requestId);
      } catch (error) {
        finish(error);
      }
    });
  }
  dispose() {
    this.closed = true;
    for (const controller of this.controllers) controller.abort();
    this.controllers.clear();
    this.cache.clear();
    this.failed.clear();
  }
}
