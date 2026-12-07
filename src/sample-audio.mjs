import { resolveAssetURL } from "./asset-revisions.mjs";
// Sample-only sound output. A result interrupts action sounds and is never queued
// to play late after resume, a new round, a background transition or a mute.
export class SampleAudio {
  constructor({
    files,
    initialNames,
    contextFactory = () =>
      new (globalThis.AudioContext || globalThis.webkitAudioContext)(),
    fetcher = globalThis.fetch,
    timeoutMs = 4000,
    cooldowns = {},
  } = {}) {
    Object.assign(this, {
      files,
      initialNames,
      contextFactory,
      fetcher,
      timeoutMs,
      cooldowns,
    });
    this.lastPlays = new Map();
    this.buffers = new Map();
    this.pending = new Map();
    this.controllers = new Set();
    this.active = new Set();
    this.muted = false;
    this.closed = false;
    this.plays = {};
    this.errors = [];
    this.resultToken = null;
    this.context = null;
  }
  prepare(names = this.initialNames ?? Object.keys(this.files)) {
    if (this.closed) return Promise.resolve(false);
    try {
      this.context ??= this.contextFactory();
    } catch {
      if (!this.errors.includes("audio-unavailable"))
        this.errors.push("audio-unavailable");
      return Promise.resolve(false);
    }
    return Promise.all(
      [...new Set(names)].map((name) => {
        if (this.buffers.has(name)) return true;
        if (this.pending.has(name)) return this.pending.get(name);
        if (!this.files[name]) return false;
        const pending = this.load(name).finally(() =>
          this.pending.delete(name),
        );
        this.pending.set(name, pending);
        return pending;
      }),
    ).then((results) => results.every(Boolean));
  }
  async load(name) {
    const entry = this.files[name];
    for (const url of Array.isArray(entry) ? entry : [entry]) {
      try {
        let bytes;
        for (let n = 0; n < 3; n++) {
          if (this.closed) return false;
          const controller = new AbortController();
          this.controllers.add(controller);
          const timer = setTimeout(() => controller.abort(), this.timeoutMs);
          try {
            if (url?.protectedAudio && typeof url.loadBytes === "function")
              bytes = await url.loadBytes({
                fetcher: this.fetcher,
                signal: controller.signal,
                cache: n ? "reload" : "default",
              });
            else {
              const response = await this.fetcher.call(
                globalThis,
                resolveAssetURL(url),
                {
                  signal: controller.signal,
                  ...(n ? { cache: "reload" } : {}),
                },
              );
              if (!response.ok) throw Error("sample-load");
              bytes = await response.arrayBuffer();
            }
            if (controller.signal.aborted) throw Error("sample-timeout");
            break;
          } catch (e) {
            if (n === 2 || this.closed) throw e;
          } finally {
            clearTimeout(timer);
            this.controllers.delete(controller);
          }
        }
        if (this.closed) return false;
        let decodeTimer;
        const buffer = await Promise.race([
          this.context.decodeAudioData(bytes),
          new Promise((_, reject) => {
            decodeTimer = setTimeout(
              () => reject(Error("sample-decode-timeout")),
              this.timeoutMs,
            );
          }),
        ]).finally(() => clearTimeout(decodeTimer));
        if (this.closed) return false;
        this.buffers.set(name, buffer);
        (this.formats ??= {})[name] =
          url?.format === "m4a" ||
          (typeof url === "string" && url.endsWith(".m4a"))
            ? "AAC"
            : url?.format === "mp3" ||
                (typeof url === "string" && url.endsWith(".mp3"))
              ? "MP3"
              : url?.format === "wav" ||
                  (typeof url === "string" && url.endsWith(".wav"))
                ? "PCM"
                : "sample";
        this.errors = this.errors.filter(
          (e) => e !== name && e !== "audio-unavailable",
        );
        return true;
      } catch {
        if (this.closed) return false;
      }
    }
    if (!this.errors.includes(name)) this.errors.push(name);
    return false;
  }
  // resume() must execute inside the user gesture, before any network await.
  // With an explicit first-screen list, unlock never launches all other samples.
  async unlock() {
    if (this.closed || this.muted) return false;
    const prepared = this.initialNames ? this.prepare([]) : this.prepare();
    try {
      const resumed = this.context?.resume();
      await prepared;
      if (this.closed || this.muted) return false;
      await resumed;
      return this.context?.state === "running";
    } catch {
      return false;
    }
  }
  play(name, { resultToken = null, volume = 0.62 } = {}) {
    if (
      this.closed ||
      this.muted ||
      this.context?.state !== "running" ||
      !this.buffers.has(name)
    )
      return false;
    if (resultToken !== null) {
      if (resultToken === this.resultToken) return false;
      this.resultToken = resultToken;
      this.stop();
    } else if ([...this.active].some((s) => s.result)) return false;
    const now = (this.context.currentTime ?? 0) * 1000,
      cooldown = Math.max(0, this.cooldowns[name] ?? 0);
    if (
      resultToken === null &&
      now - (this.lastPlays.get(name) ?? -Infinity) < cooldown
    )
      return false;
    if (this.active.size >= 8) return false;
    const source = this.context.createBufferSource(),
      gain = this.context.createGain();
    source.buffer = this.buffers.get(name);
    gain.gain.value = Number.isFinite(volume)
      ? Math.max(0, Math.min(1, volume))
      : 0.62;
    source.connect(gain);
    gain.connect(this.context.destination);
    const record = { source, gain, result: resultToken !== null };
    this.active.add(record);
    source.onended = () => {
      this.active.delete(record);
      source.disconnect();
      gain.disconnect();
    };
    source.start();
    this.lastPlays.set(name, now);
    this.plays[name] = (this.plays[name] || 0) + 1;
    return true;
  }
  stop() {
    for (const r of [...this.active]) {
      try {
        r.source.stop();
      } catch {}
      r.source.disconnect();
      r.gain.disconnect();
    }
    this.active.clear();
  }
  round() {
    this.stop();
    this.resultToken = null;
    this.lastPlays.clear();
  }
  setMuted(muted) {
    this.muted = !!muted;
    if (this.muted) this.stop();
  }
  suspend() {
    this.stop();
    this.context?.suspend().catch(() => {});
  }
  snapshot() {
    return {
      ready: this.buffers.size,
      expected: Object.keys(this.files).length,
      formats: { ...this.formats },
      muted: this.muted,
      state: this.context?.state ?? "unavailable",
      active: this.active.size,
      plays: { ...this.plays },
      errors: [...this.errors],
      sampleOnly: true,
    };
  }
  dispose() {
    this.closed = true;
    for (const c of this.controllers) c.abort();
    this.controllers.clear();
    this.stop();
    this.buffers.clear();
    this.context?.close().catch(() => {});
  }
}
