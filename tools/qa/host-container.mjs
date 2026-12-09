// Development-only hosting envelopes, never imported by an uploaded work.
export const hostContainerProfiles = Object.freeze({
  "official-preview": {
    id: "official-preview",
    title: "官方预览组件（本地运行）",
    kind: "iframe",
    official: true,
    frameWidth: 300,
    frameHeight: 586,
    topBarPx: 64,
    sandbox: "allow-scripts allow-same-origin allow-popups allow-forms",
    source: "https://creator.iqiyi.com/interactive-app/catalog/create",
  },
  "official-device": {
    id: "official-device",
    title: "官方预览组件 · 设备尺寸检查",
    kind: "iframe",
    official: true,
    device: true,
    topBarPx: 64,
    sandbox: "allow-scripts allow-same-origin allow-popups allow-forms",
    source: "https://creator.iqiyi.com/interactive-app/catalog/create",
  },
  direct: { id: "direct", title: "直接打开", kind: "direct" },
  "iqiyi-share": {
    id: "iqiyi-share",
    title: "分享页顶部栏",
    kind: "iframe",
    topBarRatio: 56 / 375,
    fullscreen: "denied",
    source: "https://m.iqiyi.com/m5/interactive/channel.html",
    evidence:
      "2026-12-09 DOM observation: 390×844 desktop viewport, topper 58.2266px; iframe 375×788.875 due to desktop scrollbar. Header scales with outer width. Mobile scrollbar and exact native bars are not certified.",
  },
  "creator-preview": {
    id: "creator-preview",
    title: "后台窄框预览",
    kind: "iframe",
    frameWidth: 300,
    frameHeight: 586,
    topBarPx: 64,
    sandbox: "allow-scripts allow-same-origin allow-popups allow-forms",
    fullscreen: "denied",
    source: "https://creator.iqiyi.com/interactive-app/catalog/create",
    evidence:
      "2026-12-09 user uploaded application: phone 300×650, header 64px, iframe and document client size 300×586. iframe has no allow/fullscreen attributes and the recorded sandbox. Native client remains unverified.",
  },
});
export function resolveHostContainers(input = ["direct"]) {
  if (!Array.isArray(input) || !input.length)
    throw Error("hostContainers must be a nonempty array");
  const seen = new Set();
  return input.map((value) => {
    const custom =
        typeof value === "object" && value !== null
          ? value
          : { profile: value },
      base = hostContainerProfiles[custom.profile];
    if (!base) throw Error("Unknown host container: " + custom.profile);
    const profile = {
      ...base,
      ...custom,
      id: custom.id ?? base.id,
      kind: base.kind,
    };
    if (!/^[a-z0-9-]+$/.test(profile.id) || seen.has(profile.id))
      throw Error("Host container ids must be unique simple names");
    seen.add(profile.id);
    for (const key of ["topBarPx", "bottomBarPx", "frameWidth", "frameHeight"])
      if (
        profile[key] !== undefined &&
        (!Number.isFinite(profile[key]) || profile[key] < 0)
      )
        throw Error("Invalid host container " + key);
    if (
      profile.topBarRatio !== undefined &&
      (!Number.isFinite(profile.topBarRatio) ||
        profile.topBarRatio < 0 ||
        profile.topBarRatio > 1)
    )
      throw Error("Invalid host container topBarRatio");
    if (base.kind === "iframe") profile.fullscreen = "denied";
    return profile;
  });
}
export function hostGeometry(profile, viewport) {
  const top =
      profile.topBarPx ??
      Math.round(viewport.width * (profile.topBarRatio ?? 0)),
    bottom = profile.bottomBarPx ?? 0;
  const width = Math.min(profile.frameWidth ?? viewport.width, viewport.width),
    height = Math.min(
      profile.frameHeight ?? viewport.height - top - bottom,
      viewport.height - top - bottom,
    );
  if (width < 100 || height < 100)
    throw Error("Host container leaves insufficient application viewport");
  return {
    outer: { ...viewport },
    application: { width, height },
    frame: {
      x: Math.round((viewport.width - width) / 2),
      y: top,
      width,
      height,
    },
    topBarPx: top,
    bottomBarPx: bottom,
  };
}
export function hostShellHtml(profile, geometry, entry) {
  const safe = String(entry)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>开发容器模拟</title><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#eee;font:12px system-ui}.bar{position:absolute;left:0;right:0;background:white;color:#586068;display:flex;align-items:center;justify-content:center;overflow:hidden}iframe{position:absolute;display:block;border:0;background:white;left:${geometry.frame.x}px;top:${geometry.frame.y}px;width:${geometry.frame.width}px;height:${geometry.frame.height}px}</style><div class="bar" style="top:0;height:${geometry.topBarPx}px">平台顶部保留区 · QA模拟</div><iframe id="qa-work" title="作品" ${profile.sandbox ? 'sandbox="allow-scripts allow-same-origin allow-popups allow-forms"' : ""} allow="autoplay; fullscreen 'none'" src="${safe}"></iframe><div class="bar" style="bottom:0;height:${geometry.bottomBarPx}px">底部保留区 · QA模拟</div></html>`;
}
// Locators/evaluate/navigation target the work frame; pointer coordinates remain
// outer-page coordinates, matching Playwright locator.boundingBox().
export function framePageFacade(frame, outerPage, geometry) {
  const appMethods = new Set([
    "evaluate",
    "evaluateHandle",
    "locator",
    "getByRole",
    "getByText",
    "getByLabel",
    "getByPlaceholder",
    "getByTestId",
    "waitForFunction",
    "waitForSelector",
    "waitForURL",
    "waitForLoadState",
    "addScriptTag",
    "addStyleTag",
    "goto",
    "url",
    "title",
    "content",
  ]);
  return new Proxy(outerPage, {
    get(target, key) {
      if (key === "viewportSize") return () => ({ ...geometry.application });
      if (key === "mainFrame") return () => frame;
      if (key === "reload")
        return (options) => frame.goto(frame.url(), options);
      const owner = appMethods.has(key) ? frame : target,
        value = owner[key];
      return typeof value === "function" ? value.bind(owner) : value;
    },
  });
}
