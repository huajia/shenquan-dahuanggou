import { findDynamicExecution } from "./dynamic-execution-check.mjs";
import { capabilityPolicy } from "./platform-capability-policy.mjs";
import crypto from "node:crypto";
export { capabilityPolicy };

export function findPlatformCapabilityWarnings(
  source,
  { file = "runtime.js", depth = 0 } = {},
) {
  const inspected = findDynamicExecution(source, { file, capabilities: true });
  const warnings = inspected
    .filter((hit) => hit.severity === "warning")
    .map((hit) => ({ file, ...hit }));
  for (const hit of inspected.filter(
    (hit) => hit.code === "DYNAMIC_EXECUTION_PARSE_ERROR",
  ))
    warnings.push({
      ...hit,
      file,
      code: "PLATFORM_CAPABILITY_INSPECTION_INCOMPLETE",
      severity: "warning",
      api: "unparsed-script",
      detail: "无法完整解析此脚本以核对平台能力；请处理语法问题。",
      policySource: capabilityPolicy.source,
    });
  // Inspect common executable Base64 resources without importing or running them.
  const resourcePattern =
    /data:(text\/javascript|application\/javascript|image\/svg\+xml|text\/html);base64,([A-Za-z0-9+/=]+)/g;
  let decodedBytes = 0;
  for (const match of source.matchAll(resourcePattern)) {
    const index = match.index,
      line = source.slice(0, index).split("\n").length,
      column = index - source.lastIndexOf("\n", index - 1),
      at = { file, index, line, column };
    try {
      if (depth >= 2) throw Error("超过内嵌代码检查层数");
      if (match[2].length > 24 * 1024 * 1024)
        throw Error("内嵌代码过大，无法完成检查");
      const bytes = Buffer.from(match[2], "base64");
      decodedBytes += bytes.length;
      if (
        decodedBytes > 16 * 1024 * 1024 ||
        bytes.toString("base64") !== match[2]
      )
        throw Error("内嵌代码格式或大小超出可检查范围");
      const ext =
          match[1] === "image/svg+xml"
            ? ".svg"
            : match[1] === "text/html"
              ? ".html"
              : ".js",
        virtual = "inline-content" + ext,
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        resource = {
          mime: match[1],
          bytes: bytes.length,
          sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
        };
      for (const hit of findPlatformCapabilityWarnings(text, {
        file: virtual,
        depth: depth + 1,
      }))
        warnings.push({
          ...hit,
          ...at,
          decodedLocation: hit.decodedLocation ?? {
            file: virtual,
            line: hit.line,
            column: hit.column,
          },
          decodedResource: resource,
          decodedResourceChain: [resource, ...(hit.decodedResourceChain ?? [])],
        });
    } catch (error) {
      warnings.push({
        ...at,
        code: "PLATFORM_INLINE_CODE_REVIEW",
        severity: "warning",
        api: "embedded-code",
        detail: error.message,
        snippet: source.slice(Math.max(0, index - 30), index + 70),
        policySource: capabilityPolicy.source,
      });
    }
  }
  return warnings.sort((a, b) => a.index - b.index);
}

export function capabilitySummary(warnings) {
  const byCode = {};
  for (const hit of warnings) byCode[hit.code] = (byCode[hit.code] ?? 0) + 1;
  return {
    policyId: capabilityPolicy.id,
    policySource: capabilityPolicy.source,
    sourceSha256: capabilityPolicy.sourceSha256,
    warningCount: warnings.length,
    requiresReview: warnings.length > 0,
    byCode,
    scope: capabilityPolicy.scope,
    indexedDBPolicy: capabilityPolicy.indexedDBPolicy,
    projectRestrictions: capabilityPolicy.projectRestrictions,
  };
}

export function printCapabilityWarnings(
  warnings,
  write = (line) => console.warn(line),
) {
  if (!warnings.length) return;
  write("[平台能力预警] " + warnings.length + "处需核对（不等同客户端已验证）");
  for (const hit of warnings)
    write(
      hit.code +
        " " +
        hit.file +
        ":" +
        hit.line +
        ":" +
        hit.column +
        " " +
        hit.api +
        " — " +
        hit.detail +
        "\n  " +
        hit.snippet,
    );
}
