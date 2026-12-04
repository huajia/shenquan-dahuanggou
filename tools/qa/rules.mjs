export const issue = (code, severity, detail, evidence = {}) => ({
  code,
  severity,
  detail,
  evidence,
});
export function checkEconomy(ledger) {
  const findings = [],
    { opening, transactions = [], closing, allowNegative = false } = ledger;
  let balance = opening;
  const ids = new Set();
  if (!Number.isFinite(opening))
    return [
      issue("ECONOMY_INVALID", "error", "Opening balance must be finite"),
    ];
  for (const [t, row] of transactions.entries()) {
    if (!row.id || ids.has(row.id))
      findings.push(
        issue(
          "ECONOMY_DUPLICATE_ID",
          "error",
          "Missing or duplicate transaction id",
          { index: t, id: row.id },
        ),
      );
    ids.add(row.id);
    if (![row.before, row.delta, row.after].every(Number.isFinite)) {
      findings.push(
        issue("ECONOMY_INVALID", "error", "Non-finite transaction", {
          index: t,
        }),
      );
      continue;
    }
    const epsilon = ledger.epsilon ?? 1e-6;
    if (
      Math.abs(row.before - balance) > epsilon ||
      Math.abs(row.before + row.delta - row.after) > epsilon
    )
      findings.push(
        issue(
          "ECONOMY_CONTRADICTION",
          "error",
          "Balance continuity or arithmetic disagrees",
          {
            index: t,
            ...row,
            expectedBefore: balance,
            expectedAfter: row.before + row.delta,
          },
        ),
      );
    if (!allowNegative && row.after < 0)
      findings.push(
        issue(
          "ECONOMY_NEGATIVE",
          "error",
          "Negative balance is not allowed by this contract",
          { index: t, after: row.after },
        ),
      );
    balance = row.after;
  }
  if (
    !Number.isFinite(closing) ||
    Math.abs(balance - closing) > (ledger.epsilon ?? 1e-6)
  )
    findings.push(
      issue("ECONOMY_CLOSING", "error", "Closing balance disagrees", {
        expected: balance,
        actual: closing,
      }),
    );
  return findings;
}
export function checkDifficulty(
  rows,
  { maxActionRatio = 1.85, maxPressureRise = 0.22, minAllowance = 1.5 } = {},
) {
  const findings = [],
    groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.family)) groups.set(row.family, []);
    groups.get(row.family).push(row);
  }
  for (const [family, list] of groups) {
    list.sort((a, b) => a.tier - b.tier);
    let last = null;
    for (const row of list) {
      const finite = (v) => Number.isFinite(v) && v > 0;
      if (
        !finite(row.budgetMs) ||
        !finite(row.expectedMs) ||
        !finite(row.actions)
      ) {
        findings.push(
          issue(
            "DIFFICULTY_INVALID",
            "error",
            "Invalid positive timing/action inputs",
            { family, row },
          ),
        );
        continue;
      }
      const pressure = row.expectedMs / row.budgetMs;
      if (row.expectedMs > row.budgetMs)
        findings.push(
          issue(
            "DIFFICULTY_IMPOSSIBLE_ESTIMATE",
            "error",
            "Declared expected duration exceeds budget",
            {
              family,
              tier: row.tier,
              expectedMs: row.expectedMs,
              budgetMs: row.budgetMs,
            },
          ),
        );
      if (finite(row.automationMs) && row.budgetMs < row.automationMs)
        findings.push(
          issue(
            "AUTOPLAY_OVER_BUDGET",
            "error",
            "Observed automation exceeds budget",
            { family, tier: row.tier },
          ),
        );
      else if (
        finite(row.automationMs) &&
        row.budgetMs / row.automationMs < minAllowance
      )
        findings.push(
          issue(
            "AUTOPLAY_LOW_ALLOWANCE",
            "review",
            "Little headroom above automation; human timing is unverified",
            { family, tier: row.tier, ratio: row.budgetMs / row.automationMs },
          ),
        );
      if (
        last &&
        (row.actions / last.actions > maxActionRatio ||
          pressure - last.pressure > maxPressureRise)
      )
        findings.push(
          issue(
            "DIFFICULTY_JUMP",
            "review",
            "Adjacent tiers have a sharp load or time-pressure change",
            {
              family,
              from: last.tier,
              to: row.tier,
              actionRatio: row.actions / last.actions,
              pressureRise: pressure - last.pressure,
            },
          ),
        );
      last = { ...row, pressure };
    }
  }
  return findings;
}
export function profileHotspots(profile, limit = 20) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n])),
    cost = new Map(),
    samples = profile.samples ?? [],
    deltas = profile.timeDeltas ?? [];
  for (let i = 0; i < samples.length; i++)
    cost.set(samples[i], (cost.get(samples[i]) ?? 0) + (deltas[i] ?? 0));
  return [...cost]
    .map(([id, selfUs]) => ({
      function: nodes.get(id)?.callFrame?.functionName || "(anonymous)",
      url: nodes.get(id)?.callFrame?.url || "",
      line: (nodes.get(id)?.callFrame?.lineNumber ?? -1) + 1,
      column: (nodes.get(id)?.callFrame?.columnNumber ?? -1) + 1,
      selfMs: selfUs / 1000,
    }))
    .sort((a, b) => b.selfMs - a.selfMs)
    .slice(0, limit);
}
