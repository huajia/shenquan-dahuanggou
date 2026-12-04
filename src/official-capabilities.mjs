import { PlatformError } from "./platform-bridge.mjs";
export class OfficialCapabilities {
  constructor(
    bridge,
    { globalRef = globalThis, now = () => performance.now() } = {},
  ) {
    this.bridge = bridge;
    this.global = globalRef;
    this.now = now;
    this.haptics = true;
    this.lastHaptic = -Infinity;
    this.streams = new Set();
    this.controllers = new Set();
    this.gyro = null;
    this.mediaPending = false;
  }
  vibrate(type = "light") {
    if (
      ![
        "selection",
        "light",
        "medium",
        "heavy",
        "success",
        "warning",
        "error",
      ].includes(type)
    )
      return Promise.reject(new TypeError("Invalid haptic type"));
    if (!this.haptics || this.now() - this.lastHaptic < 100)
      return Promise.resolve({ skipped: true });
    this.lastHaptic = this.now();
    return this.bridge.call("Device", "vibrate", { type });
  }
  setOrientation(orientation = "portrait") {
    if (!["portrait", "landscape", "auto"].includes(orientation))
      throw new TypeError("Invalid orientation");
    return this.bridge
      .call("Device", "setScreenOrientation", { orientation })
      .then((data) => {
        if (
          data?.orientation !== "portrait" &&
          data?.orientation !== "landscape"
        )
          throw new PlatformError("INVALID_RESPONSE", "官方接口未确认屏幕方向");
        return data;
      });
  }
  async selectImage({ camera = false, signal } = {}) {
    const data = await this.bridge.call(
      "Media",
      "selectImage",
      { mode: camera ? 1 : 0, forbidCrop: 1 },
      { signal, timeoutMs: 45000 },
    );
    if (typeof data?.image !== "string" || !data.image)
      throw new PlatformError("INVALID_RESPONSE", "官方选图未返回图片");
    return "data:image/jpeg;base64," + data.image;
  }
  saveImage(dataUrl, { signal } = {}) {
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(
      dataUrl,
    );
    if (!match) throw new TypeError("Expected image data URL");
    return this.bridge.call(
      "Media",
      "saveImageToGallery",
      { base64: match[2] },
      { signal, timeoutMs: 45000 },
    );
  }
  async openCapture(kind, { signal } = {}) {
    if (!["Microphone", "Camera"].includes(kind))
      throw new TypeError("Invalid capture capability");
    if (this.mediaPending)
      throw new PlatformError("BUSY", "上一项授权仍在处理中");
    this.mediaPending = true;
    const controller = new AbortController();
    this.controllers.add(controller);
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    try {
      const data = await this.bridge.call(
        kind,
        "requestAccess",
        {},
        { signal: controller.signal, timeoutMs: 45000 },
      );
      if (controller.signal.aborted)
        throw new PlatformError("ABORTED", "已停止");
      if (data?.code !== 0 || data?.data?.granted !== true)
        throw new PlatformError("PERMISSION_DENIED", "未获官方授权");
      // Native permission sheets can temporarily hide the WebView. Wait for return.
      const doc = this.global.document;
      if (doc?.hidden)
        await new Promise((resolve, reject) => {
          let timer;
          const clear = () => {
            clearTimeout(timer);
            doc.removeEventListener("visibilitychange", change);
            controller.signal.removeEventListener("abort", cancel);
          };
          const cancel = () => {
            clear();
            reject(new PlatformError("ABORTED", "采集已停止"));
          };
          const change = () => {
            if (!doc.hidden) {
              clear();
              resolve();
            }
          };
          doc.addEventListener("visibilitychange", change);
          controller.signal.addEventListener("abort", cancel, { once: true });
          timer = setTimeout(() => {
            clear();
            reject(new PlatformError("TIMEOUT", "返回页面后可重新开启互动"));
          }, 60000);
          if (controller.signal.aborted) cancel();
          else change();
        });
      // Explicitly required by the official Microphone/Camera references AFTER grant.
      const devices = this.global.navigator?.mediaDevices;
      if (typeof devices?.getUserMedia !== "function")
        throw new PlatformError(
          "CAPTURE_UNAVAILABLE",
          "当前客户端无法提供采集流",
        );
      return await new Promise((resolve, reject) => {
        let ended = false;
        const cancel = () => {
          if (ended) return;
          ended = true;
          reject(new PlatformError("ABORTED", "采集已停止"));
        };
        controller.signal.addEventListener("abort", cancel, { once: true });
        devices
          .getUserMedia({
            audio: kind === "Microphone",
            video: kind === "Camera",
          })
          .then(
            (stream) => {
              controller.signal.removeEventListener("abort", cancel);
              if (ended || controller.signal.aborted) {
                stream.getTracks().forEach((track) => track.stop());
                return;
              }
              if (this.global.document?.hidden) {
                ended = true;
                stream.getTracks().forEach((track) => track.stop());
                reject(
                  new PlatformError("BACKGROUND", "回到页面后可重新开启互动"),
                );
                return;
              }
              ended = true;
              this.streams.add(stream);
              resolve(stream);
            },
            (error) => {
              controller.signal.removeEventListener("abort", cancel);
              if (!ended) {
                ended = true;
                reject(
                  new PlatformError("CAPTURE_ERROR", "音视频流未能启动", error),
                );
              }
            },
          );
      });
    } finally {
      this.controllers.delete(controller);
      signal?.removeEventListener("abort", abort);
      this.mediaPending = false;
    }
  }
  stopCapture(stream) {
    if (!stream) return;
    stream.getTracks().forEach((track) => track.stop());
    this.streams.delete(stream);
  }
  openGyroscope(onData, onError) {
    if (this.gyro) throw new PlatformError("BUSY", "倾斜互动已开启");
    let baseline;
    const state = { stop: () => {} };
    this.gyro = state;
    state.stop = this.bridge.subscribe(
      "Device",
      "openGyroscope",
      { gyroUpdateInterval: 0.1, orientation: "1" },
      (data) => {
        if (!Number.isFinite(data?.roll)) {
          this.stopGyroscope().catch(() => {});
          onError(
            new PlatformError("INVALID_SENSOR", "官方传感器未返回有效姿态"),
          );
          return;
        }
        baseline ??= data.roll;
        onData({ ...data, relativeRoll: data.roll - baseline });
      },
      (error) => {
        if (this.gyro === state) this.stopGyroscope().catch(() => {});
        onError(error);
      },
    );
    return () => this.stopGyroscope();
  }
  async stopGyroscope() {
    const state = this.gyro;
    if (!state) return;
    this.gyro = null;
    state.stop();
    return this.bridge.call("Device", "stopGyroscope", {});
  }
  suspend() {
    for (const c of this.controllers) c.abort();
    for (const stream of [...this.streams]) this.stopCapture(stream);
    this.stopGyroscope().catch(() => {});
  }
  background() {
    for (const stream of [...this.streams]) this.stopCapture(stream);
    this.stopGyroscope().catch(() => {});
  }
  dispose() {
    this.suspend();
  }
}
