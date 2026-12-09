#!/usr/bin/env node
import {
  findDynamicExecution,
  findUnsupportedWorkers,
} from "./dynamic-execution-check.mjs";
import {
  findPlatformCapabilityWarnings,
  capabilitySummary,
} from "./platform-capability-check.mjs";
import { isExternalAuthorizationDirectory } from "./runtime-files.mjs";
import { findProjectWords } from "./project-word-check.mjs";
import { inspectProtectedText } from "./protected-text.mjs";
import { inspectProtectedAudio } from "./protected-audio.mjs";
import { auditReleaseUpdate } from "./release-update.mjs";
import fs from "node:fs";
import { encodeZipEntry } from "./zip-entry.mjs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkFileFormat, textExtensions } from "./file-format-check.mjs";
import { findPseudoProtocols } from "./pseudo-protocol-check.mjs";
export const packagePolicy = JSON.parse(
  fs.readFileSync(
    new URL("./iqiyi-package-policy.json", import.meta.url),
    "utf8",
  ),
);
export const browserPolicy = {
  ...packagePolicy,
  id: "browser-no-worker",
  source: { url: null },
  official: {
    ...packagePolicy.official,
    maxBytes: Number.MAX_SAFE_INTEGER,
    maxFiles: 65535,
    allowedExtensions: [...packagePolicy.official.allowedExtensions, ".mjs"],
  },
};
export function policyFor(target = "browser") {
  if (target === "browser") return browserPolicy;
  if (target === "iqiyi") return packagePolicy;
  throw Error("Unknown target profile: " + target);
}
export { zipDeflateOptions } from "./zip-entry.mjs";
export function auditRelease(
  input,
  { archiveName = null, policy = packagePolicy } = {},
) {
  const root = path.resolve(input),
    issues = [],
    warnings = [],
    wordFindings = [],
    protectedTextPackets = [],
    protectedAudioPackets = [],
    files = [],
    add = (code, file, detail, extra = {}) =>
      issues.push({ code, file, detail, ...extra }),
    allowed = new Set(policy.official.allowedExtensions),
    forbiddenWord = policy.project.forbiddenWords.length
      ? new RegExp(
          policy.project.forbiddenWords
            .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
            .join("|"),
          "giu",
        )
      : /(?!)/g,
    forbiddenPath =
      /(?:^|[\\/])(?:src|source|node_modules|\.git|\.svn|\.hg|tests?|__tests__|\.cache|coverage|__pycache__|\.vscode|\.idea|\.next|\.turbo)(?:[\\/]|$)|\.map$/iu;
  function walk(dir, relative = "") {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (isExternalAuthorizationDirectory(e, relative)) continue;
      const abs = path.join(dir, e.name),
        rel = path.posix.join(relative, e.name);
      if (e.isSymbolicLink()) {
        add("SYMLINK", rel, "Linked files/directories are not packaged");
        continue;
      }
      if (e.isDirectory()) walk(abs, rel);
      else if (e.isFile()) files.push({ abs, rel });
      else add("SPECIAL_FILE", rel, "Not a regular file");
    }
  }
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory())
    add("MISSING_ROOT", root, "Release directory does not exist");
  else walk(root);
  if (!files.some((f) => f.rel === policy.official.entry))
    add("MISSING_INDEX", "index.html", "Root index.html is required");
  if (archiveName) {
    const name = path.basename(archiveName);
    forbiddenWord.lastIndex = 0;
    if (forbiddenWord.test(name))
      add("FORBIDDEN_ARCHIVE_WORD", name, "Forbidden project term in ZIP name");
    if (
      path.extname(name).toLowerCase() !== ".zip" ||
      !/^[A-Za-z0-9\u3400-\u9fff~_.-]+$/u.test(name)
    )
      add(
        "INVALID_ARCHIVE_NAME",
        name,
        "ZIP extension and official filename characters required",
      );
  }
  if (files.length > policy.official.maxFiles)
    add(
      "FILE_COUNT_LIMIT",
      root,
      files.length + " files > " + policy.official.maxFiles,
    );
  // Match the ZIP writer: one end record, two headers and two UTF-8 names per file.
  const updateIssues =
    fs.existsSync(root) && fs.statSync(root).isDirectory()
      ? auditReleaseUpdate(root)
      : [];
  const releaseEntry =
    !updateIssues.length && fs.existsSync(path.join(root, "release.json"))
      ? JSON.parse(fs.readFileSync(path.join(root, "release.json"), "utf8"))
      : null;
  const officialIdentifiers = policy.project.officialIdentifiers.map(
    (item) => ({
      ...item,
      files:
        releaseEntry && item.files.includes("app.js")
          ? [...item.files, releaseEntry.entry]
          : item.files,
    }),
  );
  let unpackedBytes = 0,
    zipBytes = 22;
  const fileHashes = [],
    formats = {},
    folded = new Set();
  for (const { abs, rel } of files) {
    const ext = path.extname(rel).toLowerCase(),
      b = fs.readFileSync(abs),
      byteHash = crypto.createHash("sha256").update(b).digest("hex"),
      noticeRule = (policy.project.requiredLicenseNotices ?? []).find(
        (n) => n.file === rel,
      ),
      requiredNotice = noticeRule?.sha256 === byteHash ? noticeRule : null;
    if (noticeRule && !requiredNotice)
      add(
        "LICENSE_NOTICE_MISMATCH",
        rel,
        "Required license notice differs from its reviewed bytes",
      );
    unpackedBytes += b.length;
    zipBytes +=
      30 + 46 + 2 * Buffer.byteLength(rel) + encodeZipEntry(b).data.length;
    fileHashes.push({ path: rel, bytes: b.length, sha256: byteHash });
    formats[ext] = (formats[ext] || 0) + 1;
    forbiddenWord.lastIndex = 0;
    if (forbiddenWord.test(rel))
      add("FORBIDDEN_PATH_WORD", rel, "Forbidden project term in filename");
    if (!allowed.has(ext))
      add("UNSUPPORTED_EXTENSION", rel, ext || "Missing extension");
    if (
      !/^[A-Za-z0-9\u3400-\u9fff~_.\/-]+$/u.test(rel) ||
      rel.split("/").some((x) => x === ".." || x === ".") ||
      rel.includes("..")
    )
      add(
        "INVALID_PATH",
        rel,
        "Spaces, traversal or unsupported filename characters",
      );
    if (folded.has(rel.toLowerCase()))
      add("DUPLICATE_CASE_PATH", rel, "Case-insensitive duplicate path");
    folded.add(rel.toLowerCase());
    if (!ext) add("NO_EXTENSION", rel, "Every runtime file needs an extension");
    if (
      forbiddenPath.test(rel) ||
      /(?:^|\/)(?:package(?:-lock)?\.json|tsconfig(?:\.[a-z]+)?\.json|jsconfig\.json|\.env(?:\..*)?|\.npmrc|\.eslintrc(?:\..*)?)$/i.test(
        rel,
      )
    )
      add("DEVELOPMENT_FILE", rel, "Development-only path or source map");
    const format = allowed.has(ext)
      ? checkFileFormat(ext === ".mjs" ? ".js" : ext, b)
      : null;
    if (format && !format.ok) add("FORMAT_MISMATCH", rel, format.reason);
    if (textExtensions.has(ext) || ext === ".mjs") {
      let text;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(b);
      } catch {
        continue;
      }
      if (policy.id === packagePolicy.id)
        warnings.push(...findPlatformCapabilityWarnings(text, { file: rel }));
      const protectedText = inspectProtectedText(text, {
          file: rel,
          enforceWords: policy.project.forbiddenWords.length > 0,
        }),
        protectedAudio = inspectProtectedAudio(text, { file: rel });
      protectedTextPackets.push(...protectedText.packets);
      protectedAudioPackets.push(...protectedAudio.spans);
      for (const hit of [...protectedText.issues, ...protectedAudio.issues])
        add(
          hit.code,
          rel,
          hit.detail ?? "Protected original content failed review",
          hit,
        );
      for (const hit of findProjectWords(text, {
        file: rel,
        officialIdentifiers,
        words: policy.project.forbiddenWords,
        protectedAudio: protectedAudio.spans,
      })) {
        wordFindings.push({
          file: rel,
          ...hit,
          requiredLicenseNotice: requiredNotice?.id ?? null,
          noticeSha256: requiredNotice?.sha256 ?? null,
        });
        if (
          !hit.officialIdentifier &&
          !requiredNotice &&
          !hit.protectedAudioData
        )
          add(
            "FORBIDDEN_WORD",
            rel,
            hit.word + " at line " + hit.line + ", column " + hit.column,
            hit,
          );
      }
      for (const hit of findPseudoProtocols(
        text,
        policy.project.forbiddenSchemes,
      ))
        add(
          "FORBIDDEN_PSEUDO_PROTOCOL",
          rel,
          "Detected " + hit.scheme + ": pseudo-protocol",
          hit,
        );
      for (const hit of [
        ...findDynamicExecution(text, { file: rel }),
        ...findUnsupportedWorkers(text, { file: rel }),
      ])
        add(hit.code, rel, hit.detail, hit);
    }
  }
  issues.push(...updateIssues);
  if (zipBytes > policy.official.maxBytes)
    add(
      "SIZE_LIMIT",
      archiveName ?? root,
      "ZIP " + zipBytes + " bytes > " + policy.official.maxBytes,
    );
  return {
    root,
    passed: !issues.length,
    warnings,
    platformCapabilities:
      policy.id === packagePolicy.id
        ? { enabled: true, ...capabilitySummary(warnings) }
        : {
            enabled: false,
            target: "browser",
            warningCount: 0,
            requiresReview: false,
          },
    policyId: policy.id,
    policySource: policy.source.url,
    officialExtensions: [...allowed],
    excludedRootDirectories: [],
    authorizationFilesIncluded: true,
    zipBytes,
    maxZipBytes: policy.official.maxBytes,
    unpackedBytes,
    fileCount: files.length,
    fileHashes,
    formats,
    forbiddenPattern: forbiddenWord.source,
    wordFindings,
    protectedTextPackets,
    protectedAudioPackets,
    reviewedRuntimeEntry: releaseEntry
      ? {
          file: releaseEntry.entry,
          sha256: releaseEntry.entrySha256,
          source: "verified-release-descriptor",
        }
      : null,
    formatCheckScope:
      "UTF-8/JSON/XML plus binary signature/container structure; not full codec decoding",
    dynamicExecutionScope:
      "AST inspection of all runtime JS, HTML/SVG/XML executable scripts and event attributes including vendor. eval, Function constructors, common static aliases/call/apply/bind/Reflect and string timers; parse failure blocks. No arbitrary runtime data-flow proof.",
    pseudoProtocolScope:
      "All package text including vendor, comments and strings; direct and up to three layers of JS/HTML/percent escapes; not arbitrary runtime evaluation",
    issues,
  };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const root = path.resolve(process.argv[2] ?? "dist"),
    reportPath = path.resolve(process.argv[3] ?? "release-audit.json");
  if (reportPath === root || reportPath.startsWith(root + path.sep))
    throw Error("Audit report must be outside runtime directory");
  const profile = process.argv[5] ?? "iqiyi";
  const report = auditRelease(root, {
    archiveName: process.argv[4],
    policy: policyFor(profile),
  });
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) process.exitCode = 1;
}
