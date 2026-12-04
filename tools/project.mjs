import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { checkDocsIndex } from "./docs-index.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
if (process.argv[2] !== "doctor")
  throw Error("Use: node tools/project.mjs doctor");
const [major, minor] = process.versions.node.split(".").map(Number);
const issues = [];
if (major < 22 || (major === 22 && minor < 12))
  issues.push({
    code: "NODE_VERSION",
    required: ">=22.12.0",
    actual: process.versions.node,
    repair:
      "Install Node 22.12+ or Node 24; check which node executable your terminal uses.",
  });
for (const name of ["vite", "three", "esbuild", "pixi.js"])
  try {
    require.resolve(name);
  } catch {
    issues.push({ code: "MISSING_DEPENDENCY", name, repair: "npm ci" });
  }
const documentation = checkDocsIndex(root);
console.log(
  JSON.stringify(
    {
      ready: issues.length === 0,
      node: { version: process.versions.node, executable: process.execPath },
      example: "examples/island",
      issues,
      documentation: documentation.passed
        ? "current"
        : {
            warning: "Run npm run docs:index after documentation edits",
            issues: documentation.issues,
          },
    },
    null,
    2,
  ),
);
if (issues.length) process.exitCode = 1;
