import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { pathToFileURL } from "node:url";
import { runtimeFiles } from "../runtime-files.mjs";
import { playwright, qaDependencyPath } from "./dependencies.mjs";
import { inspectLayout } from "./layout-probe.mjs";
import { profileHotspots, issue } from "./rules.mjs";
import { instrumentCanvasText, inspectCanvasText } from "./canvas-probe.mjs";
import { instrumentStartup } from "./startup-probe.mjs";
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".woff2": "font/woff2",
};
export function nestedServer(root) {
  const files = new Map(runtimeFiles(root).map((f) => [f.name, f.data])),
    prefix = "/__qa__/nested/upload-729/";
  const server = http.createServer((req, res) => {
    let name;
    try {
      name = decodeURIComponent(new URL(req.url, "http://local").pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (!name.startsWith(prefix)) {
      res.writeHead(404).end();
      return;
    }
    name = name.slice(prefix.length) || "index.html";
    const data = files.get(name);
    if (!data) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader(
      "Content-Type",
      mime[path.posix.extname(name)] ?? "application/octet-stream",
    );
    res.setHeader("Cache-Control", "no-store");
    res.end(data);
  });
  return {
    server,
    prefix,
    async start() {
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      return "http://127.0.0.1:" + server.address().port + prefix;
    },
    close: () => new Promise((r) => server.close(r)),
  };
}
function instrument() {
  const counts = { calls: {}, clears: 0, fullCanvasClears: {}, longTasks: [] };
  for (const name of [
    "clearRect",
    "drawImage",
    "fillText",
    "strokeText",
    "getImageData",
    "save",
    "restore",
  ]) {
    const original = CanvasRenderingContext2D.prototype[name];
    CanvasRenderingContext2D.prototype[name] = function (...args) {
      counts.calls[name] = (counts.calls[name] ?? 0) + 1;
      if (name === "clearRect" && this.canvas.isConnected) {
        counts.clears++;
        const key = this.canvas.id || "(unnamed)";
        counts.fullCanvasClears[key] = (counts.fullCanvasClears[key] ?? 0) + 1;
      }
      return original.apply(this, args);
    };
  }
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        counts.longTasks.push({ start: e.startTime, duration: e.duration });
        if (counts.longTasks.length > 100) counts.longTasks.shift();
      }
    }).observe({ type: "longtask", buffered: true });
  } catch {}
  Object.defineProperty(window, "__qaReadPerformance", {
    value: () => ({
      ...counts,
      time: performance.now(),
      calls: { ...counts.calls },
      fullCanvasClears: { ...counts.fullCanvasClears },
    }),
    configurable: true,
  });
}
async function bounded(promise, label, milliseconds = 15000) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(Error(label + " timed out after " + milliseconds + "ms")),
          milliseconds,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function browserQuality({
  runtime,
  reportDir,
  adapter,
  viewports = [
    { width: 390, height: 844 },
    { width: 820, height: 1180 },
  ],
  browser = { channel: "chrome" },
  layout = {},
  trace = true,
}) {
  fs.mkdirSync(reportDir, { recursive: true });
  const served = nestedServer(runtime),
    base = await served.start(),
    pw = playwright(),
    runs = [];
  let instance;
  try {
    instance = await pw.chromium.launch({ headless: true, ...browser });
    for (const viewport of viewports) {
      const tag = viewport.width + "x" + viewport.height,
        context = await instance.newContext({
          viewport,
          deviceScaleFactor: 1,
          isMobile: true,
          hasTouch: true,
        });
      let cdp,
        page,
        startup = null,
        profileStarted = false,
        hotspots = [],
        profileWindow = null;
      const findings = [],
        network = [],
        checkpoints = [],
        errors = [];
      try {
        if (trace)
          await context.tracing.start({
            screenshots: true,
            snapshots: true,
            sources: false,
          });
        page = await context.newPage();
        page.setDefaultTimeout(15000);
        await page.addInitScript(instrumentStartup);
        await page.addInitScript(instrument);
        await page.addInitScript(instrumentCanvasText);
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("requestfailed", (req) =>
          network.push({
            url: req.url().replace(base, "./"),
            failure: req.failure()?.errorText,
          }),
        );
        page.on("response", (response) => {
          if (response.status() >= 400)
            network.push({
              url: response.url().replace(base, "./"),
              status: response.status(),
            });
        });
        try {
          cdp = await context.newCDPSession(page);
          await cdp.send("Profiler.enable");
          await cdp.send("Performance.enable");
        } catch (e) {
          findings.push(issue("CPU_PROFILE_UNAVAILABLE", "review", e.message));
        }
        const project = await import(pathToFileURL(adapter).href),
          entry = base + (project.query ?? "");
        await page.goto(entry, { waitUntil: "domcontentloaded" });
        await project.ready?.(page, {
          markStartup: (name) =>
            page.evaluate((value) => window.__qaMarkStartup(value), name),
        });
        startup = await page.evaluate(
          (ready) => window.__qaFinishStartup(ready),
          typeof project.ready === "function",
        );
        const environment = await page.evaluate(() => ({
          userAgent: navigator.userAgent,
          versionMatch: navigator.userAgent.match(/Chrome\/(\d+)/)?.[1] ?? null,
          dpr: devicePixelRatio,
          flags: {
            roundRect:
              typeof CanvasRenderingContext2D.prototype.roundRect ===
              "function",
            compressionStream: typeof CompressionStream === "function",
            mediaRecorder: typeof MediaRecorder === "function",
            offscreenCanvas: typeof OffscreenCanvas === "function",
            cryptoSubtle: !!crypto.subtle,
          },
        }));
        // Profile an isolated play window before injecting axe or inspecting layout.
        // Otherwise the expensive accessibility audit would dominate the game profile.
        if (cdp)
          try {
            const before = await page.evaluate(() =>
                window.__qaReadPerformance(),
              ),
              metricsBefore = await cdp.send("Performance.getMetrics");
            await cdp.send("Profiler.start");
            profileStarted = true;
            if (project.profile) await project.profile(page);
            else await page.waitForTimeout(800);
            const { profile } = await cdp.send("Profiler.stop");
            profileStarted = false;
            const after = await page.evaluate(() =>
                window.__qaReadPerformance(),
              ),
              metricsAfter = await cdp.send("Performance.getMetrics");
            fs.writeFileSync(
              path.join(reportDir, tag + ".cpuprofile"),
              JSON.stringify(profile),
            );
            hotspots = profileHotspots(profile);
            profileWindow = {
              durationMs: after.time - before.time,
              drawCalls: Object.fromEntries(
                Object.keys(after.calls).map((k) => [
                  k,
                  after.calls[k] - (before.calls[k] ?? 0),
                ]),
              ),
              clearCalls: after.clears - before.clears,
              longTasks: after.longTasks.filter((t) => t.start >= before.time),
              metricsBefore: metricsBefore.metrics,
              metricsAfter: metricsAfter.metrics,
              scope:
                "Isolated play window before axe/layout scanning. Canvas instrumentation remains active; CPU samples do not measure GPU duration.",
            };
          } catch (e) {
            findings.push(issue("CPU_PROFILE_FAILED", "review", e.message));
          }
        async function checkpoint(name, options = {}) {
          const visual = await page.evaluate(inspectLayout, {
              ...layout,
              ...options,
            }),
            canvas = inspectCanvasText(
              await page.evaluate(() => window.__qaReadCanvasText()),
            ),
            filename =
              tag + "-" + String(checkpoints.length).padStart(2, "0") + ".png";
          visual.findings.push(...canvas.findings);
          await page.screenshot({ path: path.join(reportDir, filename) });
          let axe = { status: "not-run" };
          try {
            if (!(await page.evaluate(() => !!window.axe)))
              await page.addScriptTag({
                path: qaDependencyPath("axe-core", "axe.min.js"),
              });
            const axeResult = await bounded(
              page.evaluate(async () => {
                const result = await window.axe.run(document, {
                  runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] },
                });
                return {
                  violations: result.violations.map((v) => ({
                    id: v.id,
                    impact: v.impact,
                    help: v.help,
                    nodes: v.nodes
                      .map((n) => ({
                        target: n.target,
                        summary: n.failureSummary,
                      }))
                      .slice(0, 20),
                  })),
                  incomplete: result.incomplete.map((v) => ({
                    id: v.id,
                    nodes: v.nodes.length,
                  })),
                };
              }),
              "axe audit",
            );
            axe = { status: "completed", ...axeResult };
          } catch (e) {
            axe = { status: "unavailable", reason: e.message };
          }
          const performance = await page.evaluate(() => ({
            ...window.__qaReadPerformance(),
            resources: performance
              .getEntriesByType("resource")
              .map((e) => ({
                url: e.name.replace(location.origin, ""),
                initiator: e.initiatorType,
                durationMs: e.duration,
                transferBytes: e.transferSize,
                decodedBytes: e.decodedBodySize,
              }))
              .sort((a, b) => b.durationMs - a.durationMs)
              .slice(0, 30),
          }));
          checkpoints.push({
            name,
            screenshot: filename,
            layout: visual,
            canvas,
            axe,
            performance,
            project: await project.snapshot?.(page),
          });
          return checkpoints.at(-1);
        }
        await checkpoint("ready");
        for (const scenario of project.scenarios ?? []) {
          try {
            await scenario.run({ page, checkpoint, base, viewport, findings });
          } catch (error) {
            findings.push(
              issue("SCENARIO_FAILED", "error", error.message, {
                scenario: scenario.name,
              }),
            );
            try {
              await checkpoint("failed: " + scenario.name);
            } catch {}
          }
        }
        findings.push(
          ...errors.map((detail) => issue("BROWSER_ERROR", "error", detail)),
        );
        runs.push({
          viewport,
          environment,
          startup,
          findings,
          network,
          checkpoints,
          hotspots,
          profileWindow,
          cpuProfile: profileWindow ? tag + ".cpuprofile" : null,
          nativeClientVerified: false,
        });
      } catch (error) {
        if (!startup && page)
          try {
            startup = await page.evaluate(
              () => window.__qaFinishStartup?.(false) ?? null,
            );
          } catch {}
        runs.push({
          viewport,
          startup,
          findings: [
            ...findings,
            issue("BROWSER_RUN_FAILED", "error", error.message),
          ],
          network,
          checkpoints,
          nativeClientVerified: false,
        });
      } finally {
        if (profileStarted)
          try {
            await cdp.send("Profiler.stop");
          } catch {}
        if (trace)
          try {
            await context.tracing.stop({
              path: path.join(reportDir, tag + "-trace.zip"),
            });
          } catch {}
        await context.close();
      }
    }
  } finally {
    if (instance) await instance.close();
    await served.close();
  }
  return {
    runs,
    scope:
      "Desktop browser with portrait touch viewports; CPU sampling includes QA instrumentation. Not native-client or physical-device performance.",
    deploymentPrefix: served.prefix,
  };
}
