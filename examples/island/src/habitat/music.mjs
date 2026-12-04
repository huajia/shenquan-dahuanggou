import manifest from "../../art/audio/music-manifest.json" with { type: "json" };
const url = new URL("../../art/audio/background-music.m4a", import.meta.url)
  .href;

// Keep the original full-length island loop; stream it instead of decoding the whole track.
export class IslandMusic {
  constructor({
    createAudio = () => new Audio(url),
    createContext = () =>
      new (globalThis.AudioContext || globalThis.webkitAudioContext)(),
    changed = () => {},
  } = {}) {
    Object.assign(this, {
      createAudio,
      createContext,
      changed,
      enabled: true,
      suspended: false,
      awakened: false,
      disposed: false,
      media: null,
      context: null,
      pending: null,
    });
  }
  async activate() {
    if (this.disposed) return;
    this.awakened = true;
    if (!this.enabled || this.suspended) return;
    if (!this.media) {
      this.context = this.createContext();
      this.media = this.createAudio();
      this.media.loop = true;
      this.media.preload = "none";
      this.source = this.context.createMediaElementSource(this.media);
      this.gain = this.context.createGain();
      this.gain.gain.value = manifest.music.gain;
      this.source.connect(this.gain);
      this.gain.connect(this.context.destination);
    }
    if (this.pending) return this.pending;
    this.pending = (async () => {
      try {
        await this.context.resume();
        if (this.disposed || !this.enabled || this.suspended) return;
        await this.media.play();
        if (!this.enabled || this.suspended || this.disposed)
          this.media.pause();
        this.changed(this.state());
      } catch {
        this.changed("unavailable");
      } finally {
        this.pending = null;
      }
    })();
    return this.pending;
  }
  state() {
    return this.disposed
      ? "disposed"
      : !this.enabled
        ? "muted"
        : this.suspended
          ? "paused"
          : this.media && !this.media.paused
            ? "playing"
            : "idle";
  }
  setEnabled(enabled) {
    this.enabled = !!enabled;
    this.sync();
  }
  setSuspended(suspended) {
    this.suspended = !!suspended;
    this.sync();
  }
  sync() {
    if (!this.enabled || this.suspended) {
      this.media?.pause();
      void this.context?.suspend().catch(() => {});
    } else if (this.awakened) void this.activate();
    this.changed(this.state());
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.media?.pause();
    if (this.media) {
      this.media.removeAttribute("src");
      this.media.load();
    }
    this.source?.disconnect();
    this.gain?.disconnect();
    void this.context?.close().catch(() => {});
    this.changed("disposed");
  }
}
