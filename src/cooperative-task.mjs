// Page-local task execution. This module contains no native worker creation,
// probing or timeout before startup. The controller owns bounded chunks/yields.
export class CooperativeTask {
  constructor(
    loadRuntime,
    {
      Channel = globalThis.MessageChannel,
      changed = () => {},
      createCanvas,
    } = {},
  ) {
    if (typeof loadRuntime !== "function" || typeof Channel !== "function")
      throw Error("A task controller and MessageChannel are required");
    Object.assign(this, { Channel, changed, createCanvas });
    this.onmessage = null;
    this.onerror = null;
    this.onmessageerror = null;
    this.mode = "loading";
    this.closed = false;
    this.queue = [];
    this.timers = new Set();
    this.ready = Promise.resolve()
      .then(loadRuntime)
      .then((start) => this.start(start));
    this.ready.catch((error) => {
      if (!this.closed) {
        this.queue.length = 0;
        this.closeChannels();
        if (typeof this.cleanup === "function") {
          try {
            this.cleanup();
          } catch {}
          this.cleanup = null;
        }
        this.setMode("failed");
        this.onerror?.(error);
      }
    });
  }
  setMode(mode) {
    this.mode = mode;
    this.changed(mode);
  }
  start(start) {
    if (this.closed) return;
    const channel = new this.Channel();
    this.channel = channel;
    let receive;
    channel.port1.onmessage = (event) => {
      if (!this.closed) this.onmessage?.(event);
    };
    channel.port1.onmessageerror = (event) => this.onmessageerror?.(event);
    channel.port2.onmessage = (event) => {
      if (!this.closed)
        try {
          Promise.resolve(receive?.(event)).catch((error) =>
            this.onerror?.(error),
          );
        } catch (error) {
          this.onerror?.(error);
        }
    };
    const schedule = (fn, ms, ...args) => {
      if (this.closed) return 0;
      const id = setTimeout(() => {
        this.timers.delete(id);
        if (!this.closed) fn(...args);
      }, ms);
      this.timers.add(id);
      return id;
    };
    this.cleanup = start({
      cooperative: true,
      postMessage: (value, transfer = []) => {
        if (!this.closed) channel.port2.postMessage(value, transfer);
      },
      setMessageHandler: (fn) => {
        receive = fn;
      },
      setTimeout: schedule,
      clearTimeout: (id) => {
        this.timers.delete(id);
        clearTimeout(id);
      },
      createCanvas:
        this.createCanvas ??
        ((w, h) => {
          if (typeof OffscreenCanvas === "function")
            return new OffscreenCanvas(w, h);
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          canvas.convertToBlob = (options) =>
            new Promise((resolve, reject) =>
              canvas.toBlob(
                (blob) =>
                  blob
                    ? resolve(blob)
                    : reject(Error("Canvas encoding failed")),
                options?.type,
                options?.quality,
              ),
            );
          return canvas;
        }),
    });
    if (typeof receive !== "function")
      throw Error("Task did not install its controller");
    this.setMode("main");
    for (const [value, transfer] of this.queue.splice(0))
      this.postMessage(value, transfer);
  }
  postMessage(value, transfer = []) {
    if (this.closed || this.mode === "failed") return;
    if (this.mode === "loading") this.queue.push([value, transfer]);
    else this.channel.port1.postMessage(value, transfer);
  }
  closeChannels() {
    this.channel?.port1.close();
    this.channel?.port2.close();
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }
  terminate() {
    if (this.closed) return;
    this.closed = true;
    this.queue.length = 0;
    this.closeChannels();
    try {
      if (typeof this.cleanup === "function") this.cleanup();
    } finally {
      this.setMode("stopped");
    }
  }
}
