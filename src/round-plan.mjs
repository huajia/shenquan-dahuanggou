// A variant is an authored setup, not another copy of a template counted as a level.
// The app owns authored content; the engine only validates and schedules its identity.
export function resolveRound(entry, plugins) {
  const value = typeof entry === "string" ? { template: entry } : entry;
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !plugins.has(value.template)
  )
    throw Error("互动模板未注册");
  const variant = value.variant ?? null;
  const authored = plugins.get(value.template).authoredVariants;
  if (
    variant !== null &&
    (!Number.isSafeInteger(variant) ||
      variant < 1 ||
      variant > 65535 ||
      (authored && !authored.includes(variant)))
  )
    throw Error("关卡变体未注册");
  const levelId = variant === null ? null : `${value.template}-${variant}`;
  if (value.levelId !== undefined && value.levelId !== levelId)
    throw Error("关卡标识与模板变体不一致");
  return Object.freeze({ template: value.template, variant, levelId });
}
export function resolvePlan(plan, plugins) {
  if (!Array.isArray(plan) || !plan.length || plan.length > 16)
    throw Error("互动编排需要1至16关");
  return plan.map((entry) => resolveRound(entry, plugins));
}
