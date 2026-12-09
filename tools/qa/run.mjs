import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { readProject } from "../engine.mjs";
import { auditRelease, policyFor } from "../release-audit.mjs";
import { auditAssetPaths } from "./assets.mjs";
import { browserQuality } from "./browser.mjs";
import { issue } from "./rules.mjs";
import { qaPreviewViewports } from "../preview-ui/devices.mjs";
export function projectPath(root, name) {
  if (typeof name !== "string" || !name)
    throw Error("Project-relative path required");
  const p = path.resolve(root, name);
  if (p === root || !p.startsWith(root + path.sep))
    throw Error("QA path leaves project: " + name);
  let ancestor = p;
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
  if (
    !fs.realpathSync(ancestor).startsWith(fs.realpathSync(root) + path.sep) &&
    ancestor !== root
  )
    throw Error("QA linked path leaves project");
  return p;
}
const escape = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
export function renderQualityHtml(report) {
  const rows = report.findings
    .map(
      (f) =>
        "<tr><td>" +
        escape(f.severity) +
        "</td><td>" +
        escape(f.code) +
        "</td><td>" +
        escape(f.detail) +
        "</td><td><pre>" +
        escape(JSON.stringify(f.evidence ?? {}, null, 2)) +
        "</pre></td></tr>",
    )
    .join("");
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>开发验收报告</title><style>body{font:15px system-ui;margin:24px;color:#24303a}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccd4d9;padding:8px;text-align:left;vertical-align:top}pre{white-space:pre-wrap;overflow-wrap:anywhere;max-width:65vw}img{max-height:420px;max-width:45vw}h2{margin-top:36px}</style><h1>开发验收报告：${report.passed ? "机械门禁通过" : "发现需处理的问题"}</h1><p>${escape(report.scope)}</p><p>机械错误 ${report.findings.filter((f) => f.severity === "error").length}；审阅项 ${report.findings.filter((f) => f.severity === "review").length}。未经覆盖的项目列为缺口，不计通过。</p><p><a href="report.json">完整数据与覆盖范围</a> · <a href="media-encoding.json">逐文件实际编码</a></p><table><tr><th>级别</th><th>规则</th><th>说明</th><th>证据</th></tr>${rows}</table>${(report.browser?.runs ?? []).map((run) => "<h2>" + escape(run.viewport.width + "×" + run.viewport.height + " · " + (run.hostContainer?.title ?? "直接打开") + " · 应用 " + (run.applicationViewport?.width ?? "?") + "×" + (run.applicationViewport?.height ?? "?")) + "</h2><p>CPU热点是采样自耗时，包含检测开销，不等于GPU耗时。</p><pre>" + escape(JSON.stringify({ officialPreview: run.officialPreview ?? null, startup: run.startup ?? null, hotspots: run.hotspots ?? [] }, null, 2)) + "</pre>" + (run.checkpoints ?? []).map((c) => "<figure><figcaption>" + escape(c.name) + '</figcaption><a href="' + escape(c.screenshot) + '"><img src="' + escape(c.screenshot) + '"></a></figure>').join("")).join("")}<h2>覆盖缺口</h2><pre>${escape(JSON.stringify(report.gaps, null, 2))}</pre></html>`;
}
export async function runQuality(
  projectFile,
  { browserName = "chromium" } = {},
) {
  const { root, config } = readProject(projectFile);
  if (!config.qa?.config)
    throw Error("Declare qa.config in the project workflow");
  const options = JSON.parse(
      fs.readFileSync(projectPath(root, config.qa.config), "utf8"),
    ),
    runtime = projectPath(root, config.runtime),
    reportDir = projectPath(
      root,
      (options.output ?? "work/qa-current") +
        (browserName === "chrome" ? "" : "-" + browserName),
    );
  if (reportDir === runtime || reportDir.startsWith(runtime + path.sep))
    throw Error("QA reports must stay outside upload runtime");
  fs.mkdirSync(reportDir, { recursive: true });
  const temp = projectPath(root, "work/.tmp");
  fs.mkdirSync(temp, { recursive: true });
  process.env.TEMP = temp;
  process.env.TMP = temp;
  process.env.TMPDIR = temp;
  const build = auditRelease(runtime, {
      policy: policyFor(config.target ?? "browser"),
    }),
    assets = auditAssetPaths(runtime),
    findings = build.issues.map((f) =>
      issue("PACKAGE_" + f.code, "error", f.detail, { file: f.file }),
    );
  findings.push(...assets.findings);
  const { auditMedia } = await import("./media-audit.mjs");
  const media = auditMedia(
    runtime,
    path.join(reportDir, "media-encoding.json"),
  );
  findings.push(...media.findings);
  const report = {
    schema: 1,
    date: new Date().toISOString(),
    passed: false,
    scope:
      "Development-only audits of this runtime hash and enumerated routes; not a claim all scenes, human difficulty or native SDK behavior have passed.",
    runtimeHashes: build.fileHashes,
    package: {
      passed: build.passed,
      fileCount: build.fileCount,
      bytes: build.unpackedBytes,
    },
    assets,
    findings,
    gaps: [],
  };
  report.media = {
    passed: media.passed,
    files: media.files.length,
    report: "media-encoding.json",
    scope: media.scope,
  };
  if (options.contractAdapter) {
    try {
      const module = await import(
        pathToFileURL(projectPath(root, options.contractAdapter)).href
      );
      report.contracts = await module.check({ root, reportDir });
      findings.push(...(report.contracts.findings ?? []));
      report.gaps.push(...(report.contracts.gaps ?? []));
    } catch (e) {
      findings.push(issue("CONTRACT_RUN_FAILED", "error", e.message));
    }
  } else
    report.gaps.push(
      "No economy/difficulty/autoplay project contract adapter is declared",
    );
  if (options.browserAdapter) {
    const browserConfig = options.browsers?.[browserName];
    if (!browserConfig) throw Error("Undeclared QA browser: " + browserName);
    const launch = { ...browserConfig };
    if (launch.executablePath)
      launch.executablePath = projectPath(root, launch.executablePath);
    if (launch.executableEnv) {
      const executable = process.env[launch.executableEnv];
      if (
        !executable ||
        !path.isAbsolute(executable) ||
        !fs.existsSync(executable)
      )
        throw Error(
          "Set " + launch.executableEnv + " to the installed test browser",
        );
      launch.executablePath = executable;
      delete launch.executableEnv;
    }
    report.browser = await browserQuality({
      runtime,
      reportDir,
      adapter: projectPath(root, options.browserAdapter),
      viewports: qaPreviewViewports(options.viewports, options.orientations),
      previewPage: options.previewPage !== false,
      hostContainers:
        options.hostContainers ??
        (config.target === "iqiyi"
          ? ["official-preview", "official-device"]
          : ["direct"]),
      browser: launch,
      layout: options.layout,
      trace: options.trace !== false,
    });
    for (const run of report.browser.runs) {
      findings.push(...run.findings);
      for (const n of run.network ?? [])
        findings.push(
          issue(
            "NETWORK_RESOURCE_FAILURE",
            "error",
            "Resource request failed in nested deployment",
            { viewport: run.viewport, ...n },
          ),
        );
      for (const c of run.checkpoints ?? []) {
        for (const f of c.layout.findings)
          findings.push({
            ...f,
            evidence: {
              ...f.evidence,
              checkpoint: c.name,
              viewport: run.viewport,
              hostContainer: run.hostContainer?.id,
              applicationViewport: run.applicationViewport,
              screenshot: c.screenshot,
            },
          });
        if (c.layout.truncated)
          report.gaps.push("Layout element cap reached at " + c.name);
        if (c.layout.canvases.length) report.gaps.push(c.layout.canvasCoverage);
        if (c.axe.status !== "completed")
          report.gaps.push("axe unavailable at " + c.name);
        for (const v of c.axe.violations ?? [])
          findings.push(
            issue("AXE_" + v.id, "review", v.help, {
              checkpoint: c.name,
              viewport: run.viewport,
              nodes: v.nodes,
            }),
          );
      }
    }
  } else report.gaps.push("No runtime browser routes are declared");
  for (const run of report.browser?.runs ?? []) {
    if (run.hostContainer?.kind === "iframe" && !run.hostContainer.official)
      report.gaps.push(
        "Host " +
          run.hostContainer.id +
          " is a local geometry/permissions simulation, not native-client certification.",
      );
    if (!run.startup) report.gaps.push("Startup timing unavailable");
    else
      for (const name of run.startup.missing)
        report.gaps.push(
          "Startup not measured: " +
            name +
            " at " +
            run.viewport.width +
            "x" +
            run.viewport.height,
        );
  }
  if (assets.unresolved.length)
    report.gaps.push(
      "Dynamic asset paths need explicit enumeration or route coverage",
    );
  report.gaps = [...new Set(report.gaps)];
  report.passed = !findings.some((f) => f.severity === "error");
  report.runtimeFingerprint = crypto
    .createHash("sha256")
    .update(JSON.stringify(build.fileHashes))
    .digest("hex");
  fs.writeFileSync(
    path.join(reportDir, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  fs.writeFileSync(
    path.join(reportDir, "index.html"),
    renderQualityHtml(report),
  );
  return {
    passed: report.passed,
    errors: findings.filter((f) => f.severity === "error").length,
    review: findings.filter((f) => f.severity === "review").length,
    report: path.join(reportDir, "index.html"),
    coverageGaps: report.gaps.length,
  };
}
