export const resultTiming = Object.freeze({ successMs: 2000, failureMs: 3000 });
export function feedbackDuration(success, requested) {
  const minimum = success ? resultTiming.successMs : resultTiming.failureMs;
  return Number.isFinite(requested)
    ? Math.max(minimum, Math.min(10000, requested))
    : minimum;
}
