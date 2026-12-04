import { issue } from "./rules.mjs";
// Review suggestions only. Numerical costs, literal/robot characters and an
// intentional mirrored sentence are not automatically wrong.
export function reviewCopy(entries) {
  const findings = [],
    patterns = [
      [
        "DEVELOPER_EXPLANATION",
        /卡面只写|长说明放在|前期随机三选一|第\s*\d+\s*次起.*(?:技能网|流派)|后台(?:统计|判定|累计)|隐藏维度\s*[:：+＋]|系统(?:读取|反推).*偏好/,
        "Possible design notes leaked into player copy",
      ],
      [
        "SYSTEM_TERMINOLOGY",
        /武器碎裂|耐久低于\s*\d+%|看广告\s*[·：:]\s*换一批/,
        "Check terminology and advertised outcome against this work’s voice",
      ],
      [
        "PSYCHOLOGY_EXPLAINED",
        /潜意识|怕一开口就.*添麻烦|因为我想让今天.*不一样/,
        "Possible fully explained motive; verify character, context and subtext",
      ],
    ];
  const repeated = { symmetric: [], negativeEnding: [] };
  for (const e of entries) {
    if (e.category === "internal-review") continue;
    const text = e.revision || e.text,
      where = { id: e.id, file: e.file, line: e.line, context: e.context };
    for (const [code, pattern, detail] of patterns)
      if (pattern.test(text))
        findings.push(
          issue("COPY_" + code, "review", detail, {
            ...where,
            text: text.slice(0, 240),
          }),
        );
    if (
      /不是[^。！？\n]{1,60}[，,而]?(?:是|而是)|今天不[^。！？\n]{1,40}就/.test(
        text,
      )
    )
      repeated.symmetric.push(where);
    if (/(?:没有|谁也没有)[^。！？\n]{1,40}[。…]*$/.test(text))
      repeated.negativeEnding.push(where);
  }
  for (const [k, rows] of Object.entries(repeated))
    if (rows.length >= 4)
      findings.push(
        issue(
          "COPY_REPEATED_" + k.toUpperCase(),
          "review",
          "Recurring sentence structure across source candidates; review rhythm and character voice",
          {
            count: rows.length,
            locations: rows.slice(0, 30),
            scope:
              "Static candidates may include inactive branches; this is not a count of consecutive displayed dialogue.",
          },
        ),
      );
  return {
    findings,
    scope:
      "Heuristic review prompts, never an automatic rewrite, spoiler detector or proof of narrative quality.",
  };
}
export function checkProgressionContracts(snapshots) {
  const findings = [];
  for (const snapshot of snapshots)
    for (const feature of snapshot.features ?? []) {
      if (
        feature.policy === "hide-until-unlocked" &&
        !feature.unlocked &&
        feature.visible
      )
        findings.push(
          issue(
            "PROGRESSION_PREMATURE_REVEAL",
            "error",
            "Project-declared hidden content appears before its unlock condition",
            { checkpoint: snapshot.id, feature: feature.id },
          ),
        );
      if (
        feature.policy === "tease-until-unlocked" &&
        !feature.unlocked &&
        feature.detailsRevealed
      )
        findings.push(
          issue(
            "PROGRESSION_SPOILER_DETAILS",
            "error",
            "Only a teaser was permitted, but full details were exposed",
            { checkpoint: snapshot.id, feature: feature.id },
          ),
        );
    }
  return findings;
}
export function checkChoiceContracts(branches) {
  const findings = [];
  for (const branch of branches) {
    if (!branch.meaningfulDifferenceRequired) continue;
    const effects = branch.choices.map((c) => JSON.stringify(c.effects));
    if (branch.choices.length > 1 && new Set(effects).size === 1)
      findings.push(
        issue(
          "CHOICE_SAME_EFFECT",
          "review",
          "Declared meaningful choices have identical recorded consequences",
          { branch: branch.id, choices: branch.choices.map((c) => c.id) },
        ),
      );
  }
  return findings;
}
