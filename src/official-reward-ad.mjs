import { PlatformError } from "./platform-bridge.mjs";
export class OfficialRewardAd {
  constructor(bridge, { timeoutMs = 180000 } = {}) {
    this.bridge = bridge;
    this.timeoutMs = timeoutMs;
    this.busy = false;
    this.uncertain = false;
    this.closed = false;
    this.sequence = 0;
    this.lastCode = null;
  }
  async show() {
    if (this.closed) throw new PlatformError("DISPOSED", "广告请求已停止");
    if (this.busy || this.uncertain)
      throw new PlatformError("REWARD_PENDING", "上一条广告结果尚未确认");
    this.busy = true;
    const id = "reward-" + ++this.sequence;
    try {
      const data = await this.bridge.call(
        "Ad",
        "showRewardAdByH5Game",
        {},
        { timeoutMs: this.timeoutMs },
      );
      if (this.closed) throw new PlatformError("DISPOSED", "广告请求已停止");
      this.lastCode = data?.code;
      if (![1001, 1002, 1003, "exception"].includes(data?.code)) {
        this.uncertain = true;
        throw new PlatformError("REWARD_UNKNOWN", "广告结果暂未确认");
      }
      return { id, earned: data.code === 1001, code: data.code };
    } catch (e) {
      if (
        ["TIMEOUT", "ABORTED", "CALL_EXCEPTION", "REWARD_UNKNOWN"].includes(
          e.code,
        )
      )
        this.uncertain = true;
      throw e;
    } finally {
      this.busy = false;
    }
  }
  snapshot() {
    return {
      busy: this.busy,
      uncertain: this.uncertain,
      lastCode: this.lastCode,
    };
  }
  dispose() {
    this.closed = true;
  }
}
