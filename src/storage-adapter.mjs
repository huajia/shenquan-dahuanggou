// Official Storage only. Runtime memory is not a substitute persistent store.
export function createStorageAdapter({ bridge, prefix = "stage:" } = {}) {
  const cache = new Map(),
    queues = new Map(),
    versions = new Map();
  async function get(key) {
    const version = versions.get(key) ?? 0;
    const data = await bridge.call("Storage", "get", { key: prefix + key });
    if (typeof data?.value !== "string")
      throw Error("Invalid official storage response");
    if ((versions.get(key) ?? 0) === version) cache.set(key, data.value);
    return cache.get(key) ?? data.value;
  }
  function set(key, value) {
    const text = String(value);
    versions.set(key, (versions.get(key) ?? 0) + 1);
    cache.set(key, text);
    const before = queues.get(key) ?? Promise.resolve();
    const next = before
      .catch(() => {})
      .then(() =>
        bridge.call("Storage", "set", { key: prefix + key, value: text }),
      );
    queues.set(key, next);
    return next.finally(() => {
      if (queues.get(key) === next) queues.delete(key);
    });
  }
  return {
    get,
    set,
    peek: (key) => cache.get(key),
    flush: () => Promise.allSettled([...queues.values()]),
  };
}
