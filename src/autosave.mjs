// Storage is supplied by the project: on iQIYI use its official adapter only.
// A failed read protects the existing record; a failed write remains dirty.
const encode = (value) =>
  JSON.stringify(value, (_, v) => {
    if (
      (typeof v === "number" && !Number.isFinite(v)) ||
      typeof v === "bigint" ||
      typeof v === "function" ||
      typeof v === "undefined"
    )
      throw Error("Save must contain finite JSON data");
    return v;
  });
export class Autosave {
  constructor({
    storage,
    key,
    schema = 1,
    validate = () => true,
    migrate,
    initial = null,
    delayMs = 600,
    maxWaitMs = 4000,
    maxBytes = 65536,
    available = () => true,
    onChange = () => {},
  } = {}) {
    if (
      !storage?.get ||
      !storage?.set ||
      !key ||
      !Number.isInteger(schema) ||
      schema < 1 ||
      !Number.isFinite(delayMs) ||
      delayMs < 0 ||
      !Number.isFinite(maxWaitMs) ||
      maxWaitMs < delayMs ||
      !Number.isSafeInteger(maxBytes) ||
      maxBytes < 1
    )
      throw Error("Invalid autosave configuration");
    Object.assign(this, {
      storage,
      key,
      schema,
      validate,
      migrate,
      initial,
      delayMs,
      maxWaitMs,
      maxBytes,
      available,
      onChange,
    });
    this.status = "idle";
    this.revision = 0;
    this.savedRevision = 0;
    this.closed = false;
    this.readable = false;
    this.text = null;
    this.timer = null;
    this.firstDirtyAt = null;
  }
  snapshot() {
    return {
      status: this.status,
      revision: this.revision,
      savedRevision: this.savedRevision,
      dirty: this.revision > this.savedRevision,
      closed: this.closed,
    };
  }
  notify() {
    if (!this.closed)
      try {
        this.onChange(this.snapshot());
      } catch {}
  }
  check(value) {
    const text = encode(value);
    if (text === undefined || this.validate(JSON.parse(text)) === false)
      throw Error("Invalid save data");
    return text;
  }
  envelope(text) {
    const result = '{"schema":' + this.schema + ',"data":' + text + "}";
    if (new TextEncoder().encode(result).byteLength > this.maxBytes)
      throw Error("Save exceeds byte budget");
    return result;
  }
  load() {
    if (this.closed) return Promise.resolve(null);
    if (this.loading) return this.loading;
    if (this.readable) return Promise.resolve(JSON.parse(this.text));
    this.status = "loading";
    this.notify();
    this.loading = (async () => {
      try {
        if (!this.available()) throw Error("Official storage unavailable");
        const raw = await this.storage.get(this.key);
        if (this.closed) return null;
        if (
          typeof raw !== "string" ||
          new TextEncoder().encode(raw).byteLength > this.maxBytes
        )
          throw Error("Invalid save record");
        let value = this.initial,
          changed = false;
        if (raw) {
          const record = JSON.parse(raw);
          if (!Number.isInteger(record?.schema) || record.schema > this.schema)
            throw Error("Unsupported save schema");
          if (record.schema !== this.schema) {
            if (!this.migrate) throw Error("Migration required");
            value = this.migrate(record.data, record.schema, this.schema);
            changed = true;
          } else value = record.data;
        }
        this.text = this.check(value);
        this.envelope(this.text);
        this.readable = true;
        this.status = "loaded";
        if (changed) {
          this.revision++;
          this.status = "dirty";
        }
        this.notify();
        return JSON.parse(this.text);
      } catch (error) {
        if (!this.closed) {
          this.error = error.message;
          this.status = "read-failed";
          this.notify();
        }
        return null;
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  }
  change(value, { immediate = false } = {}) {
    if (this.closed || !this.readable)
      throw Error("Load and validate the record before saving");
    const text = this.check(value);
    this.envelope(text);
    if (text === this.text && this.revision === this.savedRevision)
      return Promise.resolve(true);
    this.text = text;
    this.revision++;
    this.status = "dirty";
    this.firstDirtyAt ??= Date.now();
    this.notify();
    if (immediate) return this.flush();
    clearTimeout(this.timer);
    const wait = Math.min(
      this.delayMs,
      Math.max(0, this.maxWaitMs - (Date.now() - this.firstDirtyAt)),
    );
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, wait);
    return Promise.resolve(false);
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    if (this.writing) return this.writing;
    if (this.closed || !this.readable || !this.available())
      return Promise.resolve(false);
    if (this.revision === this.savedRevision) return Promise.resolve(true);
    this.writing = (async () => {
      try {
        while (!this.closed && this.savedRevision < this.revision) {
          const revision = this.revision,
            payload = this.envelope(this.text);
          this.status = "saving";
          this.notify();
          await this.storage.set(this.key, payload);
          if (this.closed) return false;
          this.savedRevision = revision;
        }
        if (this.closed) return false;
        this.status = "saved";
        this.firstDirtyAt = null;
        this.error = null;
        this.notify();
        return true;
      } catch (error) {
        if (!this.closed) {
          this.error = error.message;
          this.status = "write-failed";
          this.notify();
        }
        return false;
      } finally {
        this.writing = null;
      }
    })();
    return this.writing;
  }
  bindLifecycle({
    document: doc = globalThis.document,
    window: win = globalThis.window,
  } = {}) {
    const hidden = () => {
        if (doc?.visibilityState === "hidden") void this.flush();
      },
      leave = () => {
        void this.flush();
      };
    doc?.addEventListener("visibilitychange", hidden);
    win?.addEventListener("pagehide", leave);
    return () => {
      doc?.removeEventListener("visibilitychange", hidden);
      win?.removeEventListener("pagehide", leave);
    };
  }
  dispose() {
    if (this.closed) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.closed = true;
    this.status = "disposed";
  }
}
