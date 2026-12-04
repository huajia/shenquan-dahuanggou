// Harness for a project-owned driver. Inputs must enter the real recognizer;
// never accept a driver's own "I won" flag as the scene's success result.
export function runAutoplay({ create, cases, maxTicks = 120000 }) {
  const rows = [];
  for (const spec of cases) {
    const context = create(spec),
      dt = 1000 / spec.hz;
    let elapsed = 0,
      ticks = 0,
      outcome = null,
      error = null;
    try {
      while (
        elapsed < spec.budgetMs &&
        ticks < maxTicks &&
        (outcome = context.outcome()) === null
      ) {
        context.driver.update(dt);
        context.step(dt);
        elapsed += dt;
        ticks++;
      }
      outcome = context.outcome();
      context.assert?.();
    } catch (e) {
      error = e.message;
    }
    const trace = context.driver.snapshot?.().trace ?? [];
    rows.push({
      id: spec.id,
      seed: spec.seed,
      hz: spec.hz,
      height: spec.height,
      elapsedMs: Math.round(elapsed),
      budgetMs: spec.budgetMs,
      allowance: elapsed ? spec.budgetMs / elapsed : null,
      success: outcome === true && !error,
      error,
      ticks,
      trace: trace.slice(-160),
      scope:
        "Deterministic input simulation; not human timing or native hardware proof",
    });
    context.dispose?.();
  }
  return { passed: rows.every((r) => r.success), rows };
}
