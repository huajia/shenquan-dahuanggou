export const tailCapacity = 9,
  tailIntervalMs = 600000;
export class TailEnergy {
  constructor({ count = tailCapacity, anchor = Date.now() } = {}) {
    if (
      !Number.isSafeInteger(count) ||
      count < 0 ||
      !Number.isSafeInteger(anchor) ||
      anchor < 0
    )
      throw Error("Invalid energy state");
    this.count = count;
    this.anchor = anchor;
  }
  refresh(now) {
    if (
      !Number.isSafeInteger(now) ||
      now < this.anchor ||
      this.count >= tailCapacity
    )
      return false;
    const earned = Math.floor((now - this.anchor) / tailIntervalMs);
    if (!earned) return false;
    this.count = Math.min(tailCapacity, this.count + earned);
    this.anchor =
      this.count === tailCapacity ? now : this.anchor + earned * tailIntervalMs;
    return true;
  }
  spend(now) {
    this.refresh(now);
    if (!this.count) return false;
    if (this.count >= tailCapacity) this.anchor = Math.max(this.anchor, now);
    this.count--;
    return true;
  }
  reward(now) {
    this.count = Math.max(this.count, tailCapacity);
    this.anchor = Math.max(this.anchor, now);
  }
  add(amount, now) {
    if (!Number.isSafeInteger(amount) || amount <= 0) return false;
    this.refresh(now);
    if (!Number.isSafeInteger(this.count + amount)) return false;
    this.count += amount;
    if (this.count >= tailCapacity) this.anchor = Math.max(this.anchor, now);
    return true;
  }
  snapshot(now) {
    this.refresh(now);
    return {
      count: this.count,
      capacity: tailCapacity,
      anchor: this.anchor,
      nextInMs:
        this.count >= tailCapacity
          ? 0
          : Math.max(0, this.anchor + tailIntervalMs - now),
    };
  }
}
