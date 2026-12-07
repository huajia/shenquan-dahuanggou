import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
const engine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export function checkDependencies({
  root = engine,
  groups = ["build"],
  lock = null,
  hashes = true,
} = {}) {
  if (!lock) return checkNpmDependencies(root, groups);
  const issues = [],
    checked = [];
  if (lock.schema !== 1) throw Error("Unsupported dependency lock");
  if (Number(process.versions.node.split(".")[0]) < lock.nodeMajorMin)
    issues.push({
      code: "NODE_VERSION",
      expected: lock.nodeMajorMin,
      actual: process.versions.node,
    });
  for (const group of groups) {
    const spec = lock.groups[group];
    if (!spec) throw Error("Unknown dependency group: " + group);
    for (const pkg of spec.packages) {
      const dir = path.resolve(root, spec.directory, pkg.name),
        base = path.resolve(root, spec.directory) + path.sep;
      let failure = null;
      if (!dir.startsWith(base)) throw Error("Dependency path escapes group");
      try {
        const value = JSON.parse(
          fs.readFileSync(path.join(dir, "package.json"), "utf8"),
        );
        if (value.version !== pkg.version)
          failure = {
            code: "DEPENDENCY_VERSION",
            expected: pkg.version,
            actual: value.version,
          };
        else if (hashes)
          for (const [relative, expected] of Object.entries(pkg.files)) {
            const file = path.resolve(dir, relative);
            if (!file.startsWith(dir + path.sep))
              throw Error("Locked file escapes package");
            if (
              crypto
                .createHash("sha256")
                .update(fs.readFileSync(file))
                .digest("hex") !== expected
            ) {
              failure = { code: "DEPENDENCY_CONTENT", file: relative };
              break;
            }
          }
      } catch (error) {
        failure = {
          code: "DEPENDENCY_MISSING_OR_UNREADABLE",
          detail: error.code ?? error.message,
        };
      }
      checked.push({
        group,
        name: pkg.name,
        version: pkg.version,
        path: dir,
        passed: !failure,
      });
      if (failure)
        issues.push({
          ...failure,
          group,
          name: pkg.name,
          install: "python " + spec.install[0],
        });
    }
  }
  for (const tool of lock.externalTools ?? []) {
    if (!tool.groups.some((g) => groups.includes(g))) continue;
    const location = process.env[tool.env] || tool.path;
    let actual = null,
      detail = null;
    try {
      if (tool.kind === "node-module") {
        const require = createRequire(import.meta.url);
        let dir = path.dirname(require.resolve(location));
        while (
          !fs.existsSync(path.join(dir, "package.json")) &&
          path.dirname(dir) !== dir
        )
          dir = path.dirname(dir);
        actual = JSON.parse(
          fs.readFileSync(path.join(dir, "package.json"), "utf8"),
        ).version;
      } else {
        const result = spawnSync(location, tool.args, {
          encoding: "utf8",
          timeout: 5000,
          windowsHide: true,
        });
        if (result.error || result.status !== 0)
          throw Error(result.error?.message ?? "tool exited " + result.status);
        actual = (result.stdout + result.stderr).match(
          /(?:version\s+|Python\s+)(\d+(?:\.\d+)+)/,
        )?.[1];
      }
    } catch (error) {
      detail = error.message;
    }
    const passed = actual === tool.version;
    checked.push({
      group: "external",
      name: tool.name,
      version: actual,
      expected: tool.version,
      path: location,
      passed,
    });
    if (!passed)
      issues.push({
        code: "EXTERNAL_TOOL_VERSION_OR_MISSING",
        name: tool.name,
        expected: tool.version,
        actual,
        detail,
        configure: tool.env,
      });
  }
  return {
    passed: issues.length === 0,
    groups,
    checked,
    issues,
    scope: hashes
      ? "Pinned versions and every locked package file hash; external versions checked but their install trees and device permissions are outside this lock."
      : "Versions only",
  };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const groups = process.argv.slice(2);
  const report = checkDependencies({
    groups: groups.length ? groups : ["build", "qa"],
  });
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) process.exitCode = 1;
}

function checkNpmDependencies(root, groups) {
  const issues = [],
    checked = [],
    manifest = JSON.parse(
      fs.readFileSync(path.join(root, "package.json"), "utf8"),
    ),
    lock = JSON.parse(
      fs.readFileSync(path.join(root, "package-lock.json"), "utf8"),
    );
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 12))
    issues.push({
      code: "NODE_VERSION",
      expected: ">=22.12.0",
      actual: process.versions.node,
    });
  const names = new Set(
    groups.flatMap((g) => {
      if (g === "build")
        return [
          "esbuild",
          "terser",
          "acorn",
          "vite",
          "three",
          "pixi.js",
          "@noble/ciphers",
        ];
      if (g === "qa") return ["axe-core", "fast-check", "playwright"];
      throw Error("Unknown dependency group: " + g);
    }),
  );
  for (const name of names) {
    const expected = manifest.devDependencies?.[name],
      p = path.join(root, "node_modules", name, "package.json");
    let actual = null;
    try {
      actual = JSON.parse(fs.readFileSync(p, "utf8")).version;
    } catch {}
    const pinned = lock.packages?.["node_modules/" + name]?.version,
      passed = !!expected && expected === pinned && actual === expected;
    checked.push({ name, expected, actual, passed });
    if (!passed)
      issues.push({
        code: "DEPENDENCY_MISSING_OR_VERSION",
        name,
        expected,
        actual,
        repair: "npm ci --ignore-scripts",
      });
  }
  return {
    passed: issues.length === 0,
    groups,
    checked,
    issues,
    scope:
      "Direct tool package versions against package.json and npm package-lock. npm ci validates downloaded integrity; this check does not hash installed package contents. Python, FFmpeg and browser binaries are separate optional tools.",
  };
}
