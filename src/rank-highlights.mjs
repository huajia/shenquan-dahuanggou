import { PlatformError } from "./platform-bridge.mjs";
export class RankHighlights {
  constructor({ bridge, storage }) {
    this.bridge = bridge;
    this.storage = storage;
  }
  async read() {
    const response = await this.bridge.call("apiCall", "rank", {
      score_line: "collection",
      rank_dimension: "total",
      order: "desc",
      top_n: 10,
    });
    if (response?.code !== 0 || !Array.isArray(response?.data?.list))
      throw new PlatformError(
        "RANK_BUSINESS_ERROR",
        response?.msg || "排行榜暂不可用",
      );
    return response.data;
  }
  async report(score) {
    if (!Number.isSafeInteger(score) || score < 0)
      throw new TypeError("Invalid score");
    const response = await this.bridge.call("apiCall", "rank.report", {
      score_line: "collection",
      score,
      dims: JSON.stringify([{ d: "total", order: "desc" }]),
    });
    if (response?.code !== 0)
      throw new PlatformError(
        "RANK_BUSINESS_ERROR",
        response?.msg || "成绩未能上报",
      );
    return response.data;
  }
  async saveOwnClip(clip) {
    validateClip(clip);
    return this.storage.set("highlight", JSON.stringify(clip));
  }
  async ownClip() {
    const value = await this.storage.get("highlight");
    if (!value) return null;
    return validateClip(JSON.parse(value));
  }
}
export function validateClip(clip) {
  if (
    clip?.variant !== undefined &&
    (!Number.isInteger(clip.variant) || clip.variant < 1 || clip.variant > 5)
  )
    throw Error("回放关卡变体无效");
  if (
    clip?.viewportHeight !== undefined &&
    (!Number.isFinite(clip.viewportHeight) ||
      clip.viewportHeight < 100 ||
      clip.viewportHeight > 2000)
  )
    throw Error("回放画面尺寸无效");
  if (
    !clip ||
    clip.version !== 1 ||
    !["bloom", "parcel", "hatch", "lantern", "rope"].includes(clip.scene) ||
    !Number.isFinite(clip.duration) ||
    clip.duration < 0 ||
    clip.duration > 12000 ||
    !Array.isArray(clip.events) ||
    clip.events.length > 600
  )
    throw Error("不支持的精彩记录");
  let last = -1;
  for (const e of clip.events) {
    if (
      !Number.isFinite(e.at) ||
      e.at < last ||
      e.at > 12000 ||
      ![
        "press",
        "tap",
        "doubletap",
        "holdstart",
        "holdend",
        "dragstart",
        "drag",
        "drop",
        "cancel",
      ].includes(e.type) ||
      typeof e.target !== "string" ||
      e.target.length > 40 ||
      !Number.isFinite(e.x) ||
      !Number.isFinite(e.y) ||
      e.x < 0 ||
      e.x > 1 ||
      e.y < 0 ||
      e.y > 1
    )
      throw Error("精彩记录损坏");
    last = e.at;
  }
  return clip;
}
export class HighlightRecorder {
  begin(scene, stage, { variant = null } = {}) {
    this.clip = {
      version: 1,
      scene,
      ...(variant === null ? {} : { variant }),
      viewportHeight: 640,
      duration: 0,
      events: [],
    };
    this.stage = stage;
  }
  record(event, time) {
    if (!this.clip || this.clip.events.length >= 600) return;
    const p = event.point;
    this.clip.events.push({
      at: Math.round(time),
      type: event.type,
      target: event.target,
      x: Math.max(0, Math.min(1, p.x / this.stage.width)),
      y: Math.max(
        0,
        Math.min(1, (p.y - this.stage.height * 0.41 + 640 * 0.41) / 640),
      ),
    });
  }
  end(duration) {
    if (!this.clip) return null;
    this.clip.duration = Math.round(duration);
    const clip = this.clip;
    this.clip = null;
    return validateClip(clip);
  }
}
