// Development-only init script. No player UI, runtime import or network upload.
// Called through Playwright before navigation; all times use the page time origin.
export function instrumentStartup({ includeFrames = false } = {}) {
  if (!includeFrames && window.top !== window) return;
  const names = ["entry-executed", "core-ready", "first-playable"];
  const milestones = Object.fromEntries(names.map((name) => [name, null]));
  const tasks = [];
  let observer,
    supported = false,
    count = 0,
    totalMs = 0,
    maxMs = 0,
    result;
  const entries = (type) => {
    try {
      return performance.getEntriesByType(type);
    } catch {
      return [];
    }
  };
  const collect = (rows) => {
    for (const row of rows) {
      count++;
      totalMs += row.duration;
      maxMs = Math.max(maxMs, row.duration);
      tasks.push({ startMs: row.startTime, durationMs: row.duration });
      if (tasks.length > 100) tasks.shift();
    }
  };
  try {
    if (
      typeof PerformanceObserver === "function" &&
      (!PerformanceObserver.supportedEntryTypes ||
        PerformanceObserver.supportedEntryTypes.includes("longtask"))
    ) {
      observer = new PerformanceObserver((list) => collect(list.getEntries()));
      observer.observe({ type: "longtask", buffered: true });
      supported = true;
    }
  } catch {
    observer?.disconnect();
  }
  const mark = (name) => {
    if (!names.includes(name))
      throw Error("Unknown startup milestone: " + name);
    if (result) return false;
    if (milestones[name] === null) milestones[name] = performance.now();
    return true;
  };
  const finish = (adapterReady = false) => {
    if (result) return result;
    const observedUntilMs = performance.now();
    if (observer) {
      collect(observer.takeRecords());
      observer.disconnect();
    }
    window.removeEventListener("pagehide", stop);
    const navigation = entries("navigation")[0];
    const timing = (key) => (navigation?.[key] > 0 ? navigation[key] : null);
    const paints = entries("paint");
    const paint = (name) =>
      paints.find((row) => row.name === name)?.startTime ?? null;
    result = {
      origin: "navigation-start",
      observedUntilMs,
      hostPreparationMs: null,
      navigation: {
        responseStartMs: timing("responseStart"),
        responseEndMs: timing("responseEnd"),
        domInteractiveMs: timing("domInteractive"),
        domContentLoadedMs: timing("domContentLoadedEventEnd"),
        loadMs: timing("loadEventEnd"),
      },
      paint: {
        firstPaintMs: paint("first-paint"),
        firstContentfulPaintMs: paint("first-contentful-paint"),
      },
      milestones: { ...milestones },
      adapterReadyMs: adapterReady ? observedUntilMs : null,
      longTasks: {
        supported,
        count: supported ? count : null,
        totalMs: supported ? totalMs : null,
        maxMs: supported ? maxMs : null,
        samples: tasks.slice(),
        truncated: count > tasks.length,
      },
      resources: entries("resource")
        .filter(
          (row) => row.responseEnd > 0 && row.responseEnd <= observedUntilMs,
        )
        .sort((a, b) => b.duration - a.duration)
        .slice(0, 30)
        .map((row) => ({
          url: row.name.replace(location.origin, ""),
          initiator: row.initiatorType,
          durationMs: row.duration,
          transferBytes: row.transferSize,
          encodedBodyBytes: row.encodedBodySize,
          decodedBodyBytes: row.decodedBodySize,
        })),
      missing: [
        "hostPreparationMs",
        ...names.filter((name) => milestones[name] === null),
        ...(paint("first-contentful-paint") === null
          ? ["firstContentfulPaintMs"]
          : []),
        ...(!supported ? ["longTasks"] : []),
      ],
      scope:
        "Page navigation only; marks are adapter observation times and may lag actual readiness. " +
        "Frozen before play profiling and layout/axe. FCP does not prove interactivity. " +
        "Resource decodedBodyBytes are HTTP body bytes, not image pixels or GPU memory. " +
        "Zero transfer size may mean cache or unavailable timing. No host preparation or device-performance claim.",
    };
    return result;
  };
  const stop = () => finish(false);
  window.addEventListener("pagehide", stop, { once: true });
  Object.defineProperties(window, {
    __qaMarkStartup: { value: mark, configurable: true },
    __qaFinishStartup: { value: finish, configurable: true },
  });
}
