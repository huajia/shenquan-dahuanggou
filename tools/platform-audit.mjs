import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  findDynamicExecution,
  findUnsupportedWorkers,
} from "./dynamic-execution-check.mjs";
export function auditPlatform(root) {
  const issues = [];
  let files = 0;
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isSymbolicLink())
        throw Error("Linked runtime files are not inspected");
      if (entry.isDirectory()) walk(file);
      else if (/\.(?:[cm]?js|html|svg|xml)$/i.test(entry.name)) {
        files++;
        const name = path.relative(root, file).replaceAll("\\", "/"),
          source = fs.readFileSync(file, "utf8");
        for (const hit of [
          ...findDynamicExecution(source, { file: name }),
          ...findUnsupportedWorkers(source, { file: name }),
        ])
          issues.push({ file: name, ...hit });
      }
    }
  }
  walk(path.resolve(root));
  return {
    passed: issues.length === 0,
    files,
    issues,
    scope:
      "Target-platform runtime check: no native workers or dynamic JavaScript generation. Page-local cooperative tasks are supported.",
  };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const result = auditPlatform(process.argv[2] ?? "dist/island");
  console.log(JSON.stringify(result, null, 2));
  if (!result.passed) process.exitCode = 1;
}
