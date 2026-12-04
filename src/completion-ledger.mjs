// Only completed, known round identities are persisted through the supplied
// official storage adapter. No browser storage or alternate persistence path.
export class CompletionLedger {
  constructor({
    storage,
    completed,
    rounds,
    unlocked,
    available = () => true,
    key = "completed-rounds-v1",
  } = {}) {
    Object.assign(this, {
      storage,
      completed,
      rounds,
      unlocked,
      available,
      key,
    });
    this.known = new Map(rounds.map((r) => [r.id ?? r.levelId, r]));
    this.closed = false;
    this.status = "idle";
    this.revision = 0;
  }
  async load() {
    if (this.task) return this.task;
    if (this.closed || !this.available()) {
      this.status = "unavailable";
      return;
    }
    this.status = "loading";
    this.task = (async () => {
      try {
        const text = await this.storage.get(this.key);
        if (this.closed) return;
        if (text.length > 16000) throw Error("Completion data too large");
        const value = text ? JSON.parse(text) : { schema: 1, completed: [] };
        if (
          value.schema !== 1 ||
          !Array.isArray(value.completed) ||
          value.completed.length > this.known.size
        )
          throw Error("Invalid completion data");
        let pending = [...new Set(value.completed)].filter(
          (id) => typeof id === "string" && this.known.has(id),
        );
        for (let pass = 0; pass < this.known.size && pending.length; pass++) {
          const later = [];
          let added = 0;
          for (const id of pending)
            if (this.unlocked(this.known.get(id), this.completed)) {
              this.completed.add(id);
              added++;
            } else later.push(id);
          pending = later;
          if (!added) break;
        }
        this.status = "loaded";
      } catch {
        if (!this.closed) this.status = "read-failed";
      }
    })();
    return this.task;
  }
  save() {
    if (this.status === "loading" && this.task)
      return this.task.then(() => this.save());
    if (this.closed || !this.available()) {
      this.status = "unavailable";
      return Promise.resolve(false);
    }
    if (this.status === "read-failed") return Promise.resolve(false);
    const revision = ++this.revision,
      ids = [...this.completed].filter((id) => this.known.has(id)).sort();
    this.status = "saving";
    return this.storage
      .set(this.key, JSON.stringify({ schema: 1, completed: ids }))
      .then(
        () => {
          if (!this.closed && this.revision === revision) this.status = "saved";
          return true;
        },
        () => {
          if (!this.closed && this.revision === revision)
            this.status = "write-failed";
          return false;
        },
      );
  }
  snapshot() {
    return {
      status: this.status,
      completed: this.completed.size,
      revision: this.revision,
      officialOnly: true,
    };
  }
  dispose() {
    this.closed = true;
    this.status = "disposed";
  }
}
