// Synchronous transactions; asynchronous resource work belongs in ResourcePipeline.
export class PluginRegistry {
  constructor({ engineVersion = "0.0.0", context = {} } = {}) {
    Object.assign(this, { engineVersion, context });
    this.plugins = new Map();
    this.capabilities = new Map();
    this.cleanups = new Map();
    this.installing = null;
    this.closed = false;
  }
  install(plugin) {
    if (this.closed) throw Error("Registry disposed");
    if (this.installing) throw Error("Nested install is not supported");
    if (
      !plugin?.id ||
      typeof plugin.install !== "function" ||
      typeof plugin.register !== "function"
    )
      throw TypeError("A plugin needs id, install and register");
    if (this.plugins.has(plugin.id))
      throw Error("Plugin already installed: " + plugin.id);
    if (plugin.apiVersion !== undefined && plugin.apiVersion !== 1)
      throw Error("Unsupported plugin API version");
    for (const dependency of plugin.requires ?? [])
      if (!this.plugins.has(dependency))
        throw Error("Missing plugin dependency: " + dependency);
    for (const capability of plugin.provides ?? [])
      if (this.capabilities.has(capability))
        throw Error("Capability already registered: " + capability);
    const cleanups = [];
    this.installing = { id: plugin.id, cleanups };
    const sync = (value) => {
      if (value?.then) {
        value.catch?.(() => {});
        throw Error(
          "Use synchronous plugin install; load resources separately",
        );
      }
      return value;
    };
    try {
      const cleanup = sync(
        plugin.install(this.context, {
          own: (fn) => {
            if (typeof fn !== "function")
              throw TypeError("Cleanup must be a function");
            cleanups.push(fn);
          },
        }),
      );
      if (typeof cleanup === "function") cleanups.push(cleanup);
      sync(plugin.register(this));
      this.plugins.set(plugin.id, {
        ...plugin,
        requires: [...(plugin.requires ?? [])],
      });
      this.cleanups.set(plugin.id, cleanups);
    } catch (error) {
      const failures = [error];
      try {
        plugin.uninstall?.();
      } catch (e) {
        failures.push(e);
      }
      for (const fn of cleanups.reverse())
        try {
          fn();
        } catch (e) {
          failures.push(e);
        }
      for (const [name, record] of this.capabilities)
        if (record.pluginId === plugin.id) this.capabilities.delete(name);
      if (failures.length > 1)
        throw new AggregateError(failures, "Plugin install rolled back");
      throw error;
    } finally {
      this.installing = null;
    }
    return () => this.uninstall(plugin.id);
  }
  provide(pluginId, capability, value) {
    if (this.installing?.id !== pluginId)
      throw Error("Capabilities must be registered by the installing plugin");
    if (!capability || this.capabilities.has(capability))
      throw Error("Capability already registered/invalid: " + capability);
    this.capabilities.set(capability, { pluginId, value });
    return value;
  }
  get(name) {
    return this.capabilities.get(name)?.value;
  }
  async verify(harness) {
    const results = [];
    for (const plugin of this.plugins.values())
      if (typeof plugin.verify === "function")
        results.push({ id: plugin.id, result: await plugin.verify(harness) });
    return results;
  }
  uninstall(id) {
    const plugin = this.plugins.get(id);
    if (!plugin) return false;
    for (const p of this.plugins.values())
      if (p.requires.includes(id))
        throw Error("Plugin still required by: " + p.id);
    const failures = [];
    try {
      plugin.uninstall?.();
    } catch (e) {
      failures.push(e);
    }
    for (const fn of (this.cleanups.get(id) ?? []).reverse())
      try {
        fn();
      } catch (e) {
        failures.push(e);
      }
    for (const [name, record] of this.capabilities)
      if (record.pluginId === id) this.capabilities.delete(name);
    this.cleanups.delete(id);
    this.plugins.delete(id);
    if (failures.length)
      throw new AggregateError(failures, "Plugin uninstall cleanup failed");
    return true;
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    const errors = [];
    for (const id of [...this.plugins.keys()].reverse())
      try {
        this.uninstall(id);
      } catch (e) {
        errors.push(e);
      }
    if (errors.length)
      throw new AggregateError(errors, "Registry cleanup failed");
  }
}
