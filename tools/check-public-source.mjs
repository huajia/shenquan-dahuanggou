import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ownRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const localRoots = new Set([
  "work",
  "delivery",
  "dist",
  "build",
  "private",
  ".private",
  ".git",
]);
const localDirs = new Set(["node_modules", "__pycache__"]);
const rules = [
  [
    "personal-machine-path",
    /\b[A-Z]:[/\\](?:Users[/\\]|Story-Migrated[/\\]|CodexTools[/\\]|CodexProjects[/\\]|InteractiveApp(?:Engine|Private)[/\\])/gi,
  ],
  ["api-key", /\bsk-[A-Za-z0-9_-]{20,}/g],
  [
    "github-token",
    /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/g,
  ],
  ["aws-access-key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  [
    "private-key",
    /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/g,
  ],
  ["bearer-token", /\bBearer\s+[A-Za-z0-9_.-]{20,}/gi],
  [
    "literal-credential",
    /\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|authorization|cookie)\b["']?\s*[:=]\s*["']([^"'\r\n]{12,})["']/gi,
  ],
  ["credential-in-url", /https?:\/\/[^\s/:@]+:[^\s/@]+@[^\s/]+/gi],
];

export function inspectPublicFile(name, bytes) {
  const issues = [],
    normalized = name.replaceAll("\\", "/");
  const base = path.posix.basename(normalized);
  if (
    /(?:^|\/)(?:\.?credentials|\.?secrets|private|\.private)(?:\/|$)/i.test(
      normalized,
    ) ||
    /\.(?:dpapi|pem|key|p12|pfx|enc|pyc|pyo|zip|7z)$/i.test(base) ||
    (/^\.env(?:\.|$)/.test(base) && base !== ".env.example") ||
    /\.local\.(?:json|mjs)$/.test(base)
  ) {
    issues.push({ file: normalized, rule: "private-or-generated-file" });
  }
  const source = bytes.toString("utf8");
  for (const [rule, pattern] of rules) {
    pattern.lastIndex = 0;
    for (const match of source.matchAll(pattern)) {
      if (
        rule === "literal-credential" &&
        /^(?:YOUR[_ -]|REPLACE[_ -]|EXAMPLE[_ -]|<|\$\{)/i.test(match[1])
      )
        continue;
      issues.push({
        file: normalized,
        line: source.slice(0, match.index).split("\n").length,
        rule,
      });
    }
  }
  return issues;
}

export function checkPublicSource(root = ownRoot, { trackedFiles } = {}) {
  root = fs.realpathSync(root);
  const files = new Set(),
    issues = [];
  function walk(dir, parts = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (
        (!parts.length && localRoots.has(entry.name)) ||
        localDirs.has(entry.name)
      )
        continue;
      const relative = [...parts, entry.name].join("/"),
        full = path.join(root, relative);
      if (entry.isSymbolicLink())
        issues.push({ file: relative, rule: "linked-path" });
      else if (entry.isDirectory()) walk(full, [...parts, entry.name]);
      else files.add(relative);
    }
  }
  walk(root);
  if (trackedFiles === undefined && fs.existsSync(path.join(root, ".git"))) {
    const result = spawnSync(
      "git",
      ["-C", root, "ls-files", "--cached", "-z"],
      { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
    );
    if (result.status !== 0)
      issues.push({ file: ".git", rule: "cannot-read-tracked-files" });
    else trackedFiles = result.stdout.split("\0").filter(Boolean);
  }
  for (const relative of trackedFiles ?? [])
    files.add(relative.replaceAll("\\", "/"));
  let checked = 0;
  for (const relative of [...files].sort()) {
    const full = path.resolve(root, relative);
    if (!full.startsWith(root + path.sep)) {
      issues.push({ file: relative, rule: "path-escaped-root" });
      continue;
    }
    if (!fs.existsSync(full)) continue;
    const real = fs.realpathSync(full);
    if (real !== full) {
      issues.push({ file: relative, rule: "linked-path" });
      continue;
    }
    if (!fs.statSync(full).isFile()) continue;
    if (
      localRoots.has(relative.split("/")[0]) ||
      relative.split("/").some((part) => localDirs.has(part))
    ) {
      issues.push({ file: relative, rule: "tracked-local-file" });
    }
    checked++;
    issues.push(...inspectPublicFile(relative, fs.readFileSync(full)));
  }
  return { passed: issues.length === 0, checked, issues };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const result = checkPublicSource();
  console.log(JSON.stringify(result, null, 2));
  if (!result.passed) process.exitCode = 1;
}
