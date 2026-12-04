import { TailEnergy } from "./tail-energy.mjs";
// Supplied Storage must be the official adapter. No substitute persistent store.
export class TailLedger {
  constructor({
    storage,
    available = () => true,
    now = () => Date.now(),
    key = "tail-energy-v1",
  } = {}) {
    Object.assign(this, { storage, available, now, key });
    this.energy = new TailEnergy({ anchor: now() });
    this.status = "idle";
    this.loaded = false;
    this.readKnown = false;
    this.closed = false;
    this.attempts = new Set();
    this.rewards = new Set();
    this.revision = 0;
    this.reportExportRewardClaimed = false;
    this.writeQueue = Promise.resolve();
  }
  load() {
    if (this.task) return this.task;
    if (this.closed) return Promise.resolve();
    if (!this.available()) {
      this.status = "unavailable";
      this.loaded = true;
      return Promise.resolve();
    }
    this.status = "loading";
    this.task = (async () => {
      try {
        const text = await this.storage.get(this.key);
        if (this.closed) return;
        if (text.length > 1000) throw Error("Energy data too large");
        if (text) {
          const v = JSON.parse(text);
          if (v.schema !== 1) throw Error("Energy schema");
          if (
            v.reportExportRewardClaimed !== undefined &&
            typeof v.reportExportRewardClaimed !== "boolean"
          )
            throw Error("Reward state");
          this.energy = new TailEnergy(v);
          this.reportExportRewardClaimed = v.reportExportRewardClaimed === true;
        }
        this.energy.refresh(this.now());
        this.readKnown = true;
        this.status = "loaded";
      } catch {
        if (!this.closed) this.status = "read-failed";
      } finally {
        if (!this.closed) this.loaded = true;
      }
    })();
    return this.task;
  }
  save() {
    if (
      this.closed ||
      !this.loaded ||
      !this.readKnown ||
      !this.available() ||
      this.status === "read-failed"
    )
      return Promise.resolve(false);
    const revision = ++this.revision;
    this.status = "saving";
    const operation = this.writeQueue.then(() => {
      if (this.closed) return false;
      return this.storage
        .set(
          this.key,
          JSON.stringify({
            schema: 1,
            count: this.energy.count,
            anchor: this.energy.anchor,
            reportExportRewardClaimed: this.reportExportRewardClaimed,
          }),
        )
        .then(() => true);
    });
    this.writeQueue = operation.catch(() => {});
    return operation.then(
      (saved) => {
        if (!this.closed && revision === this.revision)
          this.status = saved ? "saved" : this.status;
        return saved;
      },
      () => {
        if (!this.closed && revision === this.revision)
          this.status = "write-failed";
        return false;
      },
    );
  }
  refresh() {
    if (this.closed) return this.energy.count;
    if (this.energy.refresh(this.now())) this.save();
    return this.energy.count;
  }
  consume(attempt) {
    if (this.closed || !this.loaded || this.attempts.has(attempt)) return false;
    this.attempts.add(attempt);
    if (!this.energy.spend(this.now())) return false;
    this.save();
    return true;
  }
  reward(id) {
    if (this.closed || !this.loaded || !id || this.rewards.has(id))
      return false;
    this.rewards.add(id);
    this.energy.reward(this.now());
    this.save();
    return true;
  }
  grant(id, amount) {
    if (
      this.closed ||
      !this.loaded ||
      !id ||
      this.rewards.has(id) ||
      !this.energy.add(amount, this.now())
    )
      return false;
    this.rewards.add(id);
    this.save();
    return true;
  }
  rewardReportExport() {
    if (this.reportRewardTask) return this.reportRewardTask;
    const task = (async () => {
      await this.load();
      if (
        this.closed ||
        !this.readKnown ||
        !this.available() ||
        this.reportExportRewardClaimed
      )
        return false;
      const revision = ++this.revision;
      this.status = "saving";
      const operation = this.writeQueue.then(async () => {
        if (this.closed || !this.available()) return false;
        const pending = new TailEnergy(this.energy.snapshot(this.now()));
        if (!pending.add(30, this.now())) return false;
        await this.storage.set(
          this.key,
          JSON.stringify({
            schema: 1,
            count: pending.count,
            anchor: pending.anchor,
            reportExportRewardClaimed: true,
          }),
        );
        if (this.closed) return false;
        this.energy.add(30, this.now());
        this.reportExportRewardClaimed = true;
        return true;
      });
      this.writeQueue = operation.catch(() => {});
      try {
        const saved = await operation;
        if (!this.closed && revision === this.revision)
          this.status = saved ? "saved" : "loaded";
        return saved;
      } catch {
        if (!this.closed && revision === this.revision)
          this.status = "write-failed";
        return false;
      }
    })();
    this.reportRewardTask = task;
    task.finally(() => {
      if (this.reportRewardTask === task) this.reportRewardTask = null;
    });
    return task;
  }
  snapshot() {
    this.refresh();
    return {
      ...this.energy.snapshot(this.closed ? this.energy.anchor : this.now()),
      status: this.status,
      loaded: this.loaded,
      officialOnly: true,
      revision: this.revision,
    };
  }
  dispose() {
    this.closed = true;
    this.status = "disposed";
  }
}
