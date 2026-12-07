import { readMediaFile } from "./media-file.mjs";

export function validReleasePath(value, extension) {
  return (
    typeof value === "string" &&
    value.length <= 300 &&
    value
      .split("/")
      .every((part) => /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part)) &&
    (!extension || value.endsWith("." + extension))
  );
}

export function validRelease(value, project) {
  return (
    value?.schema === 1 &&
    value.project === project &&
    typeof value.buildId === "string" &&
    /^[A-Za-z0-9_.-]{1,128}$/.test(value.buildId) &&
    typeof value.version === "string" &&
    value.version.length <= 40 &&
    validReleasePath(value.entry, "js") &&
    /^[a-f0-9]{64}$/.test(value.entrySha256) &&
    Number.isSafeInteger(value.entryBytes) &&
    value.entryBytes > 0 &&
    value.entryBytes <= 20_000_000 &&
    (value.stylesheet === undefined ||
      (validReleasePath(value.stylesheet, "css") &&
        /^[a-f0-9]{64}$/.test(value.stylesheetSha256) &&
        Number.isSafeInteger(value.stylesheetBytes) &&
        value.stylesheetBytes > 0 &&
        value.stylesheetBytes <= 20_000_000)) &&
    (value.resources === undefined ||
      (Array.isArray(value.resources) &&
        value.resources.length <= 1000 &&
        value.resources.every(
          (item) =>
            validReleasePath(item?.file) &&
            Number.isSafeInteger(item.bytes) &&
            item.bytes >= 0 &&
            item.bytes <= 20_000_000 &&
            /^[a-f0-9]{64}$/.test(item.sha256),
        )))
  );
}
// Checks are repeatable reads. Reload requires the user's request and a safe point.
export function createReleaseMonitor({
  project,
  buildId,
  url = "./release.json",
  baseURL = globalThis.location?.href,
  fetcher = globalThis.fetch,
  environment = globalThis,
  intervalMs = 60000,
  timeoutMs = 8000,
  canReload = () => true,
  beforeReload = () => {},
  reload = (href) => environment.location.replace(href),
  onChange = () => {},
  timer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  if (
    typeof project !== "string" ||
    !project ||
    typeof buildId !== "string" ||
    !buildId ||
    !Number.isFinite(intervalMs) ||
    intervalMs < 1000 ||
    !Number.isFinite(timeoutMs) ||
    timeoutMs <= 0
  )
    throw Error("Invalid release monitor configuration");
  const base = new URL("./", baseURL),
    endpoint = new URL(url, base),
    document = environment.document;
  if (
    endpoint.origin !== base.origin ||
    !endpoint.pathname.startsWith(base.pathname)
  )
    throw Error("Release check must stay within this work");
  let closed = false,
    started = false,
    suspended = false,
    scheduled = null,
    inflight = null,
    controller = null,
    sequence = 0,
    candidate = null,
    requested = false,
    reloading = false,
    transition = null,
    lastError = null;
  const blocked = () =>
    suspended ||
    document?.hidden === true ||
    environment.navigator?.onLine === false;
  const snapshot = () => ({
    status: closed
      ? "disposed"
      : reloading
        ? "reloading"
        : requested
          ? "waiting"
          : candidate
            ? "available"
            : "current",
    current: buildId,
    available: candidate ? { ...candidate } : null,
    requested,
    error: lastError,
  });
  const emit = () => {
    if (!closed)
      try {
        onChange(snapshot());
      } catch {}
  };
  function schedule() {
    if (scheduled !== null) clearTimer(scheduled);
    scheduled = null;
    if (started && !closed && !blocked() && !reloading)
      scheduled = timer(() => {
        scheduled = null;
        void check();
      }, intervalMs);
  }
  async function check() {
    if (closed || blocked() || reloading) return snapshot();
    if (inflight) return inflight;
    const own = (controller = new AbortController()),
      probe = new URL(endpoint);
    probe.searchParams.set("probe", Date.now().toString(36) + "-" + ++sequence);
    let deadline;
    const expired = new Promise((_, reject) => {
      deadline = timer(() => {
        const error = Error("Release check timed out");
        own.abort(error);
        reject(error);
      }, timeoutMs);
    });
    const work = (async () => {
      const response = await fetcher.call(globalThis, probe.href, {
        cache: "no-store",
        credentials: "same-origin",
        signal: own.signal,
      });
      if (!response.ok || response.status === 206)
        throw Error("Release descriptor unavailable");
      const text = await response.text();
      if (own.signal.aborted) throw own.signal.reason;
      if (text.length > 256 * 1024)
        throw Error("Release descriptor exceeds limit");
      const next = JSON.parse(text);
      if (!validRelease(next, project))
        throw Error("Invalid or unrelated release descriptor");
      if (next.buildId === buildId) {
        if (!closed && controller === own) {
          candidate = null;
          requested = false;
          lastError = null;
          emit();
        }
        return;
      }
      if (
        candidate?.buildId === next.buildId &&
        candidate.entrySha256 === next.entrySha256
      ) {
        lastError = null;
        return;
      }
      // A half-published or corrupt entry must not produce a reload prompt.
      await readMediaFile(new URL(next.entry, base).href, {
        fetcher,
        bytes: next.entryBytes,
        sha256: next.entrySha256,
        type: "text/javascript",
        cache: "reload",
        idleMs: timeoutMs,
        signal: own.signal,
        maxBytes: 20_000_000,
      });
      if (next.stylesheet)
        await readMediaFile(new URL(next.stylesheet, base).href, {
          fetcher,
          bytes: next.stylesheetBytes,
          sha256: next.stylesheetSha256,
          type: "text/css",
          cache: "reload",
          idleMs: timeoutMs,
          signal: own.signal,
          maxBytes: 20_000_000,
        });
      if (closed || own.signal.aborted || controller !== own) return;
      candidate = { ...next };
      lastError = null;
      emit();
    })();
    inflight = Promise.race([work, expired])
      .catch((error) => {
        if (!closed && !blocked() && controller === own) {
          lastError = String(error.message ?? error);
        }
      })
      .finally(() => {
        clearTimer(deadline);
        if (controller === own) {
          controller = null;
          inflight = null;
          schedule();
        }
      })
      .then(snapshot);
    return inflight;
  }
  async function safePoint() {
    if (closed || reloading || !requested || !candidate || !canReload())
      return false;
    if (transition) return transition;
    transition = Promise.resolve().then(async () => {
      const next = candidate;
      try {
        const result = await beforeReload(next);
        if (result === false) throw Error("Reload deferred by work");
        if (
          closed ||
          !requested ||
          candidate?.buildId !== next.buildId ||
          !canReload()
        )
          return false;
        const destination = new URL(baseURL);
        destination.searchParams.set("release", next.buildId);
        destination.searchParams.delete("bootAttempt");
        reloading = true;
        emit();
        controller?.abort();
        if (scheduled !== null) clearTimer(scheduled);
        scheduled = null;
        reload(destination.href);
        return true;
      } catch (error) {
        requested = false;
        reloading = false;
        lastError = String(error.message ?? error);
        emit();
        schedule();
        return false;
      } finally {
        transition = null;
      }
    });
    return transition;
  }
  function requestReload() {
    if (closed || !candidate || reloading) return Promise.resolve(false);
    requested = true;
    emit();
    return safePoint();
  }
  function pause() {
    if (scheduled !== null) clearTimer(scheduled);
    scheduled = null;
    controller?.abort();
  }
  const wake = () => {
    if (blocked()) pause();
    else void check();
  };
  const pagehide = () => {
      suspended = true;
      pause();
    },
    pageshow = () => {
      suspended = false;
      wake();
    };
  function start() {
    if (closed || started) return;
    started = true;
    environment.addEventListener?.("online", wake);
    environment.addEventListener?.("offline", wake);
    environment.addEventListener?.("pagehide", pagehide);
    environment.addEventListener?.("pageshow", pageshow);
    document?.addEventListener?.("visibilitychange", wake);
    wake();
  }
  function dispose() {
    if (closed) return;
    closed = true;
    pause();
    environment.removeEventListener?.("online", wake);
    environment.removeEventListener?.("offline", wake);
    environment.removeEventListener?.("pagehide", pagehide);
    environment.removeEventListener?.("pageshow", pageshow);
    document?.removeEventListener?.("visibilitychange", wake);
    candidate = null;
    requested = false;
  }
  return { start, check, requestReload, safePoint, snapshot, dispose };
}
