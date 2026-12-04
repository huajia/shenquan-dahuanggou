import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkEconomy,
  checkDifficulty,
  profileHotspots,
} from "../tools/qa/rules.mjs";
import { auditAssetPaths } from "../tools/qa/assets.mjs";
import {
  exportText,
  planTextEdits,
  parseTsv,
  writeTextCatalog,
} from "../tools/qa/text-catalog.mjs";
import {
  reviewCopy,
  checkProgressionContracts,
  checkChoiceContracts,
} from "../tools/qa/copy-review.mjs";
const work = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../work",
);
function fixture(run) {
  const root = fs.mkdtempSync(path.join(work, "qa-fixture-"));
  try {
    return run(root);
  } finally {
    assert.equal(path.dirname(fs.realpathSync(root)), fs.realpathSync(work));
    fs.rmSync(root, { recursive: true, force: true });
  }
}
test("ledger checker finds duplicate rewards, discontinuities and unexplained closing balances, while allowed debt stays valid", () => {
  assert.deepEqual(
    checkEconomy({
      opening: 9,
      transactions: [
        { id: "win-1", before: 9, delta: 1, after: 10 },
        { id: "lose-1", before: 10, delta: -1, after: 9 },
      ],
      closing: 9,
    }),
    [],
  );
  const bad = checkEconomy({
    opening: 10,
    transactions: [
      { id: "a", before: 10, delta: -15, after: -5 },
      { id: "a", before: 1, delta: 2, after: 4 },
    ],
    closing: 9,
  });
  for (const code of [
    "ECONOMY_DUPLICATE_ID",
    "ECONOMY_NEGATIVE",
    "ECONOMY_CONTRADICTION",
    "ECONOMY_CLOSING",
  ])
    assert.ok(bad.some((f) => f.code === code));
  assert.deepEqual(
    checkEconomy({
      opening: 1,
      transactions: [{ id: "debt", before: 1, delta: -3, after: -2 }],
      closing: -2,
      allowNegative: true,
    }),
    [],
  );
});
test("difficulty separates impossible budgets from abrupt-load review and does not turn automation into a human estimate", () => {
  const rows = [
    {
      family: "a",
      tier: 1,
      actions: 3,
      expectedMs: 2000,
      budgetMs: 5000,
      automationMs: 1800,
    },
    {
      family: "a",
      tier: 2,
      actions: 9,
      expectedMs: 4500,
      budgetMs: 5000,
      automationMs: 4000,
    },
    { family: "b", tier: 1, actions: 1, expectedMs: 6000, budgetMs: 5000 },
  ];
  const checks = checkDifficulty(rows);
  assert.ok(
    checks.some((f) => f.code === "DIFFICULTY_JUMP" && f.severity === "review"),
  );
  assert.ok(
    checks.some(
      (f) =>
        f.code === "DIFFICULTY_IMPOSSIBLE_ESTIMATE" && f.severity === "error",
    ),
  );
  assert.ok(checks.some((f) => f.code === "AUTOPLAY_LOW_ALLOWANCE"));
});
test("resource checks catch root prefix bugs, case differences, missing and escaping paths but retain valid CSS-relative and query URLs", () =>
  fixture((root) => {
    fs.mkdirSync(path.join(root, "css"));
    fs.mkdirSync(path.join(root, "assets"));
    fs.writeFileSync(path.join(root, "assets/Cat.png"), "test");
    fs.writeFileSync(
      path.join(root, "index.html"),
      '<img src="./assets/Cat.png?retry=2"><link href="css/app.css"><script src="app.js"></script>',
    );
    fs.writeFileSync(
      path.join(root, "css/app.css"),
      "p{background:url(../assets/Cat.png)}",
    );
    fs.writeFileSync(
      path.join(root, "app.js"),
      'const image="./assets/Cat.png";',
    );
    assert.equal(auditAssetPaths(root).passed, true);
    fs.appendFileSync(
      path.join(root, "index.html"),
      '<img src="/assets/Cat.png"><img src="assets/cat.png"><img src="assets/missing.png"><img src="../../out.png">',
    );
    const report = auditAssetPaths(root);
    for (const code of [
      "ASSET_ROOT_PATH",
      "ASSET_CASE",
      "ASSET_MISSING",
      "ASSET_ESCAPE",
    ])
      assert.ok(report.findings.some((f) => f.code === code));
  }));
test("text export parses templates without exporting comments, safely plans edits, and rejects stale/overlapping/placeholder damage", () =>
  fixture((root) => {
    fs.mkdirSync(path.join(root, "src"));
    fs.writeFileSync(
      path.join(root, "index.html"),
      '<p>欢迎回家</p><script>console.log("不算HTML正文")</script>',
    );
    fs.writeFileSync(
      path.join(root, "src/app.mjs"),
      '// 不要导出注释\nconst title="小猫开饭"; const message=`还有${count}只猫，<b>来吃饭</b>`;',
    );
    const catalog = exportText(root);
    assert.equal(catalog.parseErrors.length, 0);
    assert.ok(catalog.entries.some((e) => e.text.includes("{{expr:1}}")));
    assert.ok(!catalog.entries.some((e) => e.text.includes("不要导出注释")));
    assert.ok(!catalog.entries.some((e) => e.text.includes("不算HTML正文")));
    const edited = structuredClone(catalog.entries),
      row = edited.find((e) => e.kind === "js-template");
    row.revision = "还剩{{expr:1}}只猫，<b>快来吃饭</b>";
    const plan = planTextEdits(root, catalog, edited);
    assert.equal(plan.passed, true);
    assert.ok(plan.edits[0].replacement.includes("${count}"));
    assert.equal(plan.applied, false);
    row.revision = "还有两只猫";
    assert.equal(planTextEdits(root, catalog, edited).passed, false);
    row.revision = "还剩{{expr:1}}只猫，<b>快来吃饭</b>";
    fs.appendFileSync(path.join(root, "src/app.mjs"), "\n// later change");
    assert.ok(
      planTextEdits(root, catalog, edited).findings.some(
        (f) => f.code === "TEXT_STALE_SOURCE",
      ),
    );
  }));
test("text IDs survive literal wording changes, TSV quoted multiline roundtrips, and missing IDs cannot silently drop copy", () =>
  fixture((root) => {
    fs.mkdirSync(path.join(root, "src"));
    fs.writeFileSync(path.join(root, "src/app.mjs"), 'const title="原来文案";');
    const first = exportText(root, { sources: ["src"] });
    writeTextCatalog(first, path.join(root, "review"));
    const roundtrip = parseTsv(
      fs.readFileSync(path.join(root, "review/catalog.tsv"), "utf8"),
    );
    assert.equal(roundtrip[0].text, "原来文案");
    assert.equal(planTextEdits(root, first, roundtrip).passed, true);
    assert.equal(
      parseTsv('id\ttext\n"1"\t"两行\n含""引号"""')[0].text,
      '两行\n含"引号"',
    );
    assert.throws(() => parseTsv('"bad'));
    assert.ok(
      planTextEdits(root, first, []).findings.some(
        (f) => f.code === "TEXT_MISSING_ID",
      ),
    );
    fs.writeFileSync(path.join(root, "src/app.mjs"), 'const title="更新文案";');
    assert.equal(
      exportText(root, { sources: ["src"] }).entries[0].id,
      first.entries[0].id,
    );
  }));
test("CPU hotspot aggregation uses sampled self time instead of guessing total GPU cost", () => {
  const result = profileHotspots({
    nodes: [
      {
        id: 1,
        callFrame: {
          functionName: "draw",
          url: "app.js",
          lineNumber: 2,
          columnNumber: 9,
        },
      },
      {
        id: 2,
        callFrame: {
          functionName: "physics",
          url: "app.js",
          lineNumber: 3,
          columnNumber: 0,
        },
      },
    ],
    samples: [1, 2, 1],
    timeDeltas: [1000, 5000, 2000],
  });
  assert.equal(result[0].function, "physics");
  assert.equal(result[0].selfMs, 5);
  assert.equal(result[1].selfMs, 3);
  assert.equal(result[0].line, 4);
});
test("copy heuristics remain review-only while explicit hidden-content contracts can fail mechanically", () => {
  const result = reviewCopy([
    { id: "a", text: "卡面只写关键收益，长说明放在暂停面板里。" },
    { id: "b", text: "耐久低于40%，看广告 · 换一批。" },
  ]);
  assert.ok(result.findings.length >= 2);
  assert.ok(result.findings.every((f) => f.severity === "review"));
  const features = checkProgressionContracts([
    {
      id: "opening",
      features: [
        {
          id: "secret",
          policy: "hide-until-unlocked",
          unlocked: false,
          visible: true,
        },
      ],
    },
  ]);
  assert.equal(features[0].severity, "error");
  assert.equal(
    checkChoiceContracts([
      {
        id: "branch",
        meaningfulDifferenceRequired: true,
        choices: [
          { id: "a", effects: { cash: 1 } },
          { id: "b", effects: { cash: 1 } },
        ],
      },
    ])[0].severity,
    "review",
  );
});

test("asset audit handles bundled module URLs, import-map keys, query-only links and nested SVG data URLs", () =>
  fixture((root) => {
    fs.mkdirSync(path.join(root, "assets"));
    fs.writeFileSync(path.join(root, "assets", "cat.png"), "fixture");
    fs.writeFileSync(
      path.join(root, "assets", "bundle.mjs"),
      'const map={"../../art/cat.webp":new URL("./cat.png",import.meta.url).href};',
    );
    fs.writeFileSync(
      path.join(root, "index.html"),
      '<a href="?level=1">same page</a>',
    );
    fs.writeFileSync(
      path.join(root, "assets", "app.css"),
      String.raw`p{background:url("data:image/svg+xml,%3Csvg fill=\"url(%23p)\"%3E%3C/svg%3E")}`,
    );
    assert.equal(
      auditAssetPaths(root).passed,
      true,
      JSON.stringify(auditAssetPaths(root).findings),
    );
    fs.writeFileSync(
      path.join(root, "assets", "bundle.mjs"),
      'const url=new URL("./missing.png",import.meta.url);',
    );
    assert.ok(
      auditAssetPaths(root).findings.some(
        (f) => f.code === "ASSET_MISSING" && f.evidence.kind === "module-url",
      ),
    );
  }));
