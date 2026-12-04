// Called only with a stream previously granted by OfficialCapabilities.
export class OfficialAudioInput {
  constructor(capabilities) {
    this.capabilities = capabilities;
    this.level = 0;
    this.closed = false;
  }
  async start({ signal } = {}) {
    this.closed = false;
    const stream = await this.capabilities.openCapture("Microphone", {
      signal,
    });
    if (this.closed || signal?.aborted) {
      this.capabilities.stopCapture(stream);
      throw Error("已停止");
    }
    this.stream = stream;
    try {
      const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
      this.context = new Audio();
      this.source = this.context.createMediaStreamSource(stream);
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = 256;
      this.samples = new Float32Array(this.analyser.fftSize);
      this.source.connect(this.analyser);
      await new Promise((resolve, reject) => {
        let done = false;
        const cleanup = () => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", abort);
          },
          finish = (error) => {
            if (done) return;
            done = true;
            cleanup();
            error ? reject(error) : resolve();
          },
          abort = () => finish(Error("声音准备已停止")),
          timer = setTimeout(
            () => finish(Error("声音没有就绪，请重新开启互动")),
            8000,
          );
        signal?.addEventListener("abort", abort, { once: true });
        if (signal?.aborted) {
          abort();
          return;
        }
        Promise.resolve(this.context.resume()).then(() => finish(), finish);
      });
      if (this.closed || signal?.aborted) {
        this.dispose();
        throw Error("已停止");
      }
      return this;
    } catch (error) {
      this.dispose();
      throw error;
    }
  }
  sample() {
    if (this.closed || !this.analyser) return 0;
    this.analyser.getFloatTimeDomainData(this.samples);
    let sum = 0;
    for (const x of this.samples) sum += x * x;
    this.level = Math.min(1, Math.sqrt(sum / this.samples.length) * 7);
    return this.level;
  }
  dispose() {
    this.closed = true;
    this.level = 0;
    this.source?.disconnect();
    this.analyser?.disconnect();
    this.capabilities.stopCapture(this.stream);
    this.stream = null;
    this.context?.close().catch(() => {});
    this.context = null;
  }
}
