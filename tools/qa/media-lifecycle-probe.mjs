// Development-only fault injection. Install before navigation with addInitScript.
// It records real native playback; it never changes a work's progress or outcome.
export function instrumentMediaLifecycle({ mode = "observe" } = {}) {
  const modes = ["observe", "pending-audible", "gesture-per-element"];
  if (!modes.includes(mode)) throw Error("Unknown media lifecycle probe mode");
  const originalPlay = HTMLMediaElement.prototype.play,
    originalLoad = HTMLMediaElement.prototype.load;
  const records = new Map(),
    activated = new WeakSet();
  let next = 0,
    gestureTask = false,
    gestureTimer;
  // DevTools evaluate() can itself report transient userActivation. The strict
  // fixture accepts only a task opened by a trusted input event from the driver.
  const gesture = (event) => {
    if (!event.isTrusted) return;
    gestureTask = true;
    clearTimeout(gestureTimer);
    gestureTimer = setTimeout(() => {
      gestureTask = false;
    }, 0);
  };
  const gestureEvents = [
    "pointerdown",
    "pointerup",
    "touchend",
    "click",
    "keydown",
  ];
  for (const type of gestureEvents)
    document.addEventListener(type, gesture, { capture: true, passive: true });
  const row = (media) => {
    if (!records.has(media))
      records.set(media, {
        element: ++next,
        ids: [],
        loads: [],
        plays: [],
        frames: [],
        errors: [],
      });
    const record = records.get(media);
    if (media.id && !record.ids.includes(media.id)) record.ids.push(media.id);
    return record;
  };
  HTMLMediaElement.prototype.load = function () {
    row(this).loads.push({
      at: performance.now(),
      src: this.getAttribute("src"),
    });
    return originalLoad.call(this);
  };
  HTMLMediaElement.prototype.play = function () {
    const active = gestureTask;
    if (active) activated.add(this);
    const blocked =
      (mode === "pending-audible" && !this.muted) ||
      (mode === "gesture-per-element" && !activated.has(this) && !this.muted);
    row(this).plays.push({
      at: performance.now(),
      src: this.getAttribute("src"),
      muted: this.muted,
      active,
      blocked,
    });
    return blocked ? new Promise(() => {}) : originalPlay.call(this);
  };
  const frame = (event) => {
    const media = event.target;
    if (!(media instanceof HTMLMediaElement)) return;
    const record = row(media);
    if (event.type === "error")
      record.errors.push({ at: performance.now(), code: media.error?.code });
    else if (record.frames.length < 100)
      record.frames.push({
        at: performance.now(),
        event: event.type,
        time: media.currentTime,
        hidden: media.hidden,
        opacity: getComputedStyle(media).opacity,
        src: media.getAttribute("src"),
      });
  };
  for (const type of ["playing", "timeupdate", "error"])
    document.addEventListener(type, frame, true);
  Object.defineProperty(window, "__qaMediaLifecycle", {
    configurable: true,
    value: {
      read: () => ({
        mode,
        document: performance.timeOrigin,
        records: [...records.values()],
      }),
      restore() {
        HTMLMediaElement.prototype.play = originalPlay;
        HTMLMediaElement.prototype.load = originalLoad;
        clearTimeout(gestureTimer);
        for (const type of gestureEvents)
          document.removeEventListener(type, gesture, true);
        for (const type of ["playing", "timeupdate", "error"])
          document.removeEventListener(type, frame, true);
      },
    },
  });
}

export function inspectMediaLifecycle(report) {
  const findings = [];
  for (const record of report?.records ?? []) {
    const sources = new Set(record.plays.map((row) => row.src).filter(Boolean));
    for (const src of sources) {
      const loads = record.loads.filter((row) => row.src === src).length;
      const advanced = record.frames.some(
        (row) => row.src === src && row.time > 0,
      );
      if (loads >= 3 && !advanced)
        findings.push({
          code: "MEDIA_RELOAD_WITHOUT_PROGRESS",
          severity: "error",
          detail:
            "The same media was repeatedly reloaded without playback advancing.",
          element: record.element,
          ids: record.ids,
          src,
          loads,
        });
    }
  }
  return findings;
}
