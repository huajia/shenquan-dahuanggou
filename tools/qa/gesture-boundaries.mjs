// Discrete input measurements, not an assumed continuous/monotonic human limit.
export function scanParameter({ values, run }) {
  const rows = values.map((value) => ({ value, ...run(value) }));
  const successful = rows.filter((r) => r.success);
  return {
    rows,
    largestSampledSuccess: successful.length
      ? Math.max(...successful.map((r) => r.value))
      : null,
    smallestSampledFailure: rows.some((r) => !r.success)
      ? Math.min(...rows.filter((r) => !r.success).map((r) => r.value))
      : null,
    scope:
      "Sampled parameter values only. Failure/success may be non-monotonic; untested intervals are unknown.",
  };
}
export function summarizeWindows(windows, { frameMs } = {}) {
  const complete = windows.filter((w) => !w.censored),
    durations = complete.map((w) => w.endMs - w.startMs).sort((a, b) => a - b);
  return {
    observed: windows.length,
    complete: complete.length,
    censored: windows.length - complete.length,
    minMs: durations[0] ?? null,
    medianMs: durations.length
      ? durations[Math.floor(durations.length / 2)]
      : null,
    maxMs: durations.at(-1) ?? null,
    frameMs,
    scope:
      "Observed accessible target intervals; held/captured targets can remain draggable after their acquisition window ends.",
  };
}
