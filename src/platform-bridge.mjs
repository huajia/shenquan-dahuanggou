export class PlatformError extends Error {
  constructor(code, message, cause) {
    super(message, { cause });
    this.name = "PlatformError";
    this.code = code;
  }
}

// One production policy: official SDK only. No replacement transports.
export function createPlatformBridge({
  globalRef = globalThis,
  timeoutMs = 6000,
} = {}) {
  let disposed = false;
  const pending = new Set();
  function sdk() {
    return globalRef.iqiyi;
  }
  function available() {
    try {
      const api = sdk();
      if (disposed || typeof api?.nativeCallback !== "function") return false;
      if (globalRef.top && globalRef.self && globalRef.top !== globalRef.self)
        return false;
      return (
        api.isNewVersion === true ||
        !!globalRef.__$$$_qy_native_bridge_ ||
        !!globalRef.__$$$_native_call_ ||
        !!globalRef.webkit?.messageHandlers?.__$$$_qy_native_bridge_ ||
        !!globalRef.webkit?.messageHandlers?.__$$$_native_call_
      );
    } catch {
      return false;
    }
  }
  function invoke(group, method, params, callback) {
    if (!available())
      throw new PlatformError(
        "OFFICIAL_UNAVAILABLE",
        "请在爱奇艺支持的客户端内使用此功能",
      );
    const api = sdk();
    return api.nativeCallback.call(api, group, method, params, callback);
  }
  function call(group, method, params = {}, options = {}) {
    return new Promise((resolve, reject) => {
      let settled = false,
        timer,
        id;
      const signal = options.signal;
      function finish(error, value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        pending.delete(abort);
        if (error) reject(error);
        else resolve(value);
      }
      const abort = () => finish(new PlatformError("ABORTED", "操作已停止"));
      if (signal?.aborted) {
        abort();
        return;
      }
      pending.add(abort);
      signal?.addEventListener("abort", abort, { once: true });
      timer = setTimeout(
        () =>
          finish(
            new PlatformError("TIMEOUT", "官方接口暂未返回结果，请稍后再试"),
          ),
        options.timeoutMs ?? timeoutMs,
      );
      try {
        id = invoke(group, method, params, (data, error) => {
          if (error != null)
            finish(
              new PlatformError(
                error.errorCode ?? "NATIVE_ERROR",
                error.message || "官方接口未完成",
                error,
              ),
            );
          else finish(null, data);
        });
        if (id === null)
          finish(new PlatformError("TRANSPORT_UNAVAILABLE", "官方通信未建立"));
      } catch (error) {
        finish(
          error instanceof PlatformError
            ? error
            : new PlatformError("CALL_EXCEPTION", "官方接口调用失败", error),
        );
      }
    });
  }
  function subscribe(
    group,
    method,
    params,
    onData,
    onError,
    { timeoutMs: firstMs = 6000 } = {},
  ) {
    let live = true,
      received = false,
      timer;
    const cancel = () => {
      live = false;
      clearTimeout(timer);
      pending.delete(cancel);
    };
    pending.add(cancel);
    timer = setTimeout(() => {
      if (!live || received) return;
      cancel();
      onError(new PlatformError("TIMEOUT", "官方传感器暂未返回数据"));
    }, firstMs);
    try {
      invoke(group, method, params, (data, error) => {
        if (!live) return;
        if (error != null) {
          cancel();
          onError(
            new PlatformError(
              error.errorCode ?? "NATIVE_ERROR",
              error.message || "传感器不可用",
              error,
            ),
          );
        } else {
          received = true;
          clearTimeout(timer);
          onData(data);
        }
      });
    } catch (error) {
      cancel();
      onError(error);
    }
    return cancel;
  }
  return {
    hasBridge: available,
    call,
    subscribe,
    dispose() {
      disposed = true;
      for (const stop of [...pending]) stop();
      pending.clear();
    },
  };
}
