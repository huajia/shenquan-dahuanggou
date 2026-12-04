import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
const ownRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
  ),
  hash = (s) => crypto.createHash("sha256").update(s).digest("hex");
export function markdownSections(source) {
  const lines = source.split(/\r?\n/),
    sections = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const marker = lines[i].match(/^\s{0,3}(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length)
        fence = null;
      continue;
    }
    if (fence) continue;
    const m = lines[i].match(/^(#{1,3})\s+(.+?)\s*#*\s*$/);
    if (m)
      sections.push({
        title: m[2],
        level: m[1].length,
        start: i + 1,
        end: lines.length,
      });
  }
  for (let i = 0; i < sections.length; i++) {
    const next = sections
      .slice(i + 1)
      .find((s) => s.level <= sections[i].level);
    if (next) sections[i].end = next.start - 1;
  }
  return sections;
}
export function buildDocsIndex(root = ownRoot) {
  const catalogPath = path.join(root, "docs/catalog.json"),
    catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8")),
    issues = [],
    seen = new Set(),
    records = [];
  for (const entry of catalog.documents) {
    if (
      !entry.path?.startsWith("docs/") ||
      entry.path.includes("..") ||
      seen.has(entry.path) ||
      !entry.summary ||
      !entry.keywords?.length
    ) {
      issues.push("Invalid/duplicate catalog entry: " + entry.path);
      continue;
    }
    seen.add(entry.path);
    const file = path.join(root, entry.path);
    if (!fs.existsSync(file)) {
      issues.push("Missing document: " + entry.path);
      continue;
    }
    const bytes = fs.readFileSync(file),
      source = bytes.toString("utf8"),
      sections = file.endsWith(".md") ? markdownSections(source) : [];
    const hints = (entry.sections ?? [])
      .map((title) => {
        const found = sections.find((s) => s.title === title);
        if (!found)
          issues.push("Missing indexed heading: " + entry.path + " / " + title);
        return found;
      })
      .filter(Boolean);
    if (file.endsWith(".md"))
      for (const m of source.matchAll(/\]\(([^)]+)\)/g)) {
        const href = m[1].split("#")[0];
        if (!href || /^[a-z][a-z\d+.-]*:|^\//i.test(href)) continue;
        if (
          !fs.existsSync(
            path.resolve(path.dirname(file), decodeURIComponent(href)),
          )
        )
          issues.push("Broken local link: " + entry.path + " → " + href);
      }
    records.push({
      ...entry,
      sha256: hash(bytes),
      lines: source.split(/\r?\n/).length,
      sections,
      locations: hints,
    });
  }
  function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith(".md")) {
        const rel = path.relative(root, full).replaceAll("\\", "/");
        if (!seen.has(rel))
          issues.push("Document missing from catalog: " + rel);
      }
    }
  }
  walk(path.join(root, "docs"));
  for (const name of fs.readdirSync(root))
    if (
      name.endsWith(".md") &&
      ![
        "README.md",
        "AGENTS.md",
        "CONTRIBUTING.md",
        "SECURITY.md",
        "CHANGELOG.md",
        "THIRD_PARTY_NOTICES.md",
      ].includes(name)
    )
      issues.push("Move root document under docs/: " + name);
  const lines = [
    "# 共用引擎与开发工具",
    "",
    "**这是唯一文档总入口。按任务查阅，不要求通读文档。** 新作品按需取能力，公共模块不提供统一界面皮肤。约束见 [AGENTS.md](AGENTS.md)。所有项目、预览、素材、临时文件与报告放 D 盘。",
    "",
    "## 先选任务",
    "",
    "- **平时开发**：下表“日常工具”；先 doctor，更新预览用 preview。",
    "- **测试／文本／音频**：查“日常工具”的对应章节，报告留包外。",
    "- **准备上传**：查“发布与审计”；只有 release 生成上传 ZIP，须具备本次导包授权或真实上线大版本记录。",
    "- **做平台／渲染**：只查对应主题；历史来源用于追溯，不是额外必读材料。",
    "",
    "```powershell",
    "node tools/engine.mjs doctor --project examples/collection.project.json",
    "node tools/engine.mjs preview --project examples/collection.project.json",
    "node tools/engine.mjs qa --project examples/collection.project.json",
    "```",
    "",
    "## 按需查阅",
    "",
    "行号由索引工具生成；关键词可直接全文搜索。每篇至多列两个常用入口，全部章节位置在 docs/sections.json。",
    "",
  ];
  if (catalog.readmeIntro)
    lines.splice(
      0,
      lines.length,
      ...catalog.readmeIntro.split("\n"),
      "",
      "## 文档导航",
      "",
    );
  for (const group of [...new Set(records.map((r) => r.group))]) {
    lines.push(
      "### " + group,
      "",
      "| 文档与路径 | 摘要：何时看 | 快速定位 | 检索词 |",
      "|---|---|---|---|",
    );
    for (const r of records.filter((r) => r.group === group)) {
      const locations = r.locations.length
        ? r.locations
            .map((s) => "`" + s.title + "` L" + s.start + "–" + s.end)
            .join("；")
        : "L1–" + r.lines;
      lines.push(
        `| [${path.basename(r.path)}](${r.path}) | ${r.summary} | ${locations} | ${r.keywords.join("、")} |`,
      );
    }
    lines.push("");
  }
  lines.push(
    "## 搜索与维护",
    "",
    "```powershell",
    'rg -n -F "循环" docs tools/qa',
    'rg -n -F "暂停" docs src',
    "node tools/docs-index.mjs --write   # 修改文档后同步 README、章节行号与内容哈希",
    "node tools/docs-index.mjs --check   # 查漏索引、失效行号、本地链接和根目录散落文档",
    "```",
    "",
    "新增文档先在 docs/catalog.json 填写摘要、检索词和常用章节，再执行 --write。修改已有文档也要执行；日常命令提示索引过期；release 与独立 docs:check 会拒绝过期索引。README 的导航表由工具生成，修改摘要请改 catalog，不手填行号。",
    "",
    "代码入口：src/ 按需能力；tools/engine.mjs 工作模式；tools/qa/ 开发验收；examples/ 接入例子。docs/ 下的资料与 QA 依赖、报告不进作品上传包。",
    "",
  );
  const data = {
    schema: 1,
    catalogSha256: hash(fs.readFileSync(catalogPath)),
    documents: records,
  };
  return {
    issues,
    readme: lines.join("\n"),
    sections: JSON.stringify(data, null, 2) + "\n",
  };
}
export function checkDocsIndex(root = ownRoot) {
  let built;
  try {
    built = buildDocsIndex(root);
  } catch (e) {
    return { passed: false, issues: [e.message] };
  }
  const issues = [...built.issues];
  for (const [name, expected] of [
    ["README.md", built.readme],
    ["docs/sections.json", built.sections],
  ])
    if (
      !fs.existsSync(path.join(root, name)) ||
      fs.readFileSync(path.join(root, name), "utf8") !== expected
    )
      issues.push("Stale document index: " + name);
  return { passed: issues.length === 0, issues };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !["--write", "--check"].includes(args[0]))
    throw Error("Use node tools/docs-index.mjs --write | --check");
  if (args[0] === "--write") {
    const q = buildDocsIndex();
    if (q.issues.length) throw Error(q.issues.join("\n"));
    fs.writeFileSync(path.join(ownRoot, "README.md"), q.readme);
    fs.writeFileSync(path.join(ownRoot, "docs/sections.json"), q.sections);
  }
  const result = checkDocsIndex();
  console.log(JSON.stringify(result, null, 2));
  if (!result.passed) process.exitCode = 1;
}
