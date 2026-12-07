import { createReleaseMonitor } from "../../../../src/release-monitor.mjs";

// This notice belongs to the island example. Shared runtime modules stay skin-free.
export function bindIslandUpdates({
  buildInfo,
  canReload,
  save,
  beforeReload,
  blocked = () => false,
}) {
  const notice = document.getElementById("update-notice"),
    copy = document.getElementById("update-copy"),
    button = document.getElementById("update-reload"),
    later = document.getElementById("update-later");
  if (!buildInfo.enabled || !notice || !copy || !button || !later)
    return {
      refresh() {},
      safePoint() {},
      snapshot: () => ({ status: "disabled" }),
      dispose() {},
    };
  let deferred = null,
    waiting = false,
    saveFailed = false;
  const monitor = createReleaseMonitor({
    project: buildInfo.project,
    buildId: buildInfo.buildId,
    canReload,
    beforeReload: () => {
      if (save() === false) {
        saveFailed = true;
        return false;
      }
      beforeReload();
      return true;
    },
    onChange: () => render(),
  });
  function render() {
    const state = monitor.snapshot();
    waiting = state.requested;
    notice.hidden =
      !state.available ||
      state.status === "reloading" ||
      deferred === state.available.buildId ||
      blocked();
    copy.textContent = saveFailed
      ? "进度暂未保存，请稍后更新。"
      : state.requested
        ? "操作完成后将保存并载入新版本。"
        : "小岛有新版本了，更新后继续游览。";
    button.textContent = canReload() ? "保存并更新" : "完成操作后更新";
    button.disabled = state.requested || state.status === "reloading";
  }
  const update = () => {
      saveFailed = false;
      void monitor.requestReload();
    },
    postpone = () => {
      deferred = monitor.snapshot().available?.buildId;
      render();
    };
  button.addEventListener("click", update);
  later.addEventListener("click", postpone);
  monitor.start();
  document.dispatchEvent(new Event("startup-initialized"));
  const pagehide = (event) => {
    if (!event.persisted) dispose();
  };
  window.addEventListener("pagehide", pagehide);
  function dispose() {
    monitor.dispose();
    button.removeEventListener("click", update);
    later.removeEventListener("click", postpone);
    window.removeEventListener("pagehide", pagehide);
  }
  return {
    refresh: render,
    safePoint() {
      if (waiting) void monitor.safePoint();
    },
    snapshot: () => monitor.snapshot(),
    dispose,
  };
}
