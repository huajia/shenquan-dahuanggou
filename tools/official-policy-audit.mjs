import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

// Optional project policy. The platform SDK must be supplied/licensed by the user.
export function auditOfficialPolicy(configFile) {
  const config = JSON.parse(fs.readFileSync(configFile, "utf8"));
  const root = fs.realpathSync(path.dirname(path.resolve(configFile))),
    issues = [];
  const locate = (relative) => {
    if (typeof relative !== "string" || !relative)
      throw Error("Project-relative policy path required");
    const p = fs.realpathSync(path.resolve(root, relative));
    if (!p.startsWith(root + path.sep))
      throw Error("Policy path escapes project");
    return p;
  };
  const rules = [
    ["WEB_STORAGE", /\b(?:localStorage|sessionStorage|indexedDB)\b/],
    ["WEB_VIBRATION", /navigator\s*\.\s*vibrate/],
    ["WEB_SHARE", /navigator\s*\.\s*(?:share|clipboard)/],
    ["WEB_LOCATION", /navigator\s*\.\s*geolocation/],
    [
      "WEB_FILE_PICKER",
      /\b(?:FileReader|showOpenFilePicker|showSaveFilePicker)\b|type\s*=\s*["']file["']/,
    ],
    ["WEB_ORIENTATION", /screen\s*\.\s*orientation\s*\.\s*lock/],
  ];
  function walk(p) {
    const stat = fs.lstatSync(p);
    if (stat.isSymbolicLink()) throw Error("Linked policy source");
    if (stat.isDirectory())
      return fs.readdirSync(p).flatMap((n) => walk(path.join(p, n)));
    return [p];
  }
  if (!Array.isArray(config.sources) || !config.sources.length)
    throw Error("Declare explicit project sources to audit");
  for (const file of config.sources.flatMap((name) => walk(locate(name)))) {
    if (!/\.(?:mjs|js|html)$/.test(file)) continue;
    const source = fs.readFileSync(file, "utf8");
    for (const [code, re] of rules)
      if (re.test(source))
        issues.push({ code, file: path.relative(root, file) });
  }
  let sdkHash = null;
  if (!config.sdk?.path || !/^[a-f\d]{64}$/.test(config.sdk.sha256 ?? ""))
    issues.push({
      code: "SDK_NOT_PINNED",
      detail: "Supply an authorized SDK path and independently reviewed SHA256",
    });
  else {
    sdkHash = crypto
      .createHash("sha256")
      .update(fs.readFileSync(locate(config.sdk.path)))
      .digest("hex");
    if (sdkHash !== config.sdk.sha256)
      issues.push({ code: "SDK_BYTES_CHANGED", file: config.sdk.path });
  }
  return {
    policy: "project-official-capability-rules",
    passed: !issues.length,
    sdkHash,
    issues,
    scope:
      "Conservative source pattern checks on declared files plus SDK hash; not proof of platform behavior, native-client coverage or current platform compliance.",
  };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  if (!process.argv[2])
    throw Error(
      "Use: node tools/official-policy-audit.mjs POLICY.json REPORT.json",
    );
  const config = path.resolve(process.argv[2]),
    report = path.resolve(process.argv[3] ?? "work/official-policy-audit.json");
  const result = auditOfficialPolicy(config);
  fs.mkdirSync(path.dirname(report), { recursive: true });
  fs.writeFileSync(report, JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
  if (!result.passed) process.exitCode = 1;
}
