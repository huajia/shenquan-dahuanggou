import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { pathToFileURL } from "node:url";
import { runtimeFiles } from "../runtime-files.mjs";
import { playwright, qaDependencyPath } from "./dependencies.mjs";
import { inspectLayout } from "./layout-probe.mjs";
import { profileHotspots, issue } from "./rules.mjs";
import { instrumentCanvasText, inspectCanvasText } from "./canvas-probe.mjs";
import {
  resolveHostContainers,
  hostGeometry,
  hostShellHtml,
  framePageFacade,
} from "./host-container.mjs";
import { createPreviewServer } from "../preview.mjs";
import { instrumentStartup } from "./startup-probe.mjs";
import {
  instrumentMediaLifecycle,
  inspectMediaLifecycle,
} from "./media-lifecycle-probe.mjs";
import crypto from "node:crypto";
const runtimeDigest = (root) =>
  crypto
    .createHash("sha256")
    .update(
      JSON.stringify(
        runtimeFiles(root).map((file) => [
          file.name,
          crypto.createHash("sha256").update(file.data).digest("hex"),
        ]),
      ),
    )
    .digest("hex");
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
    shells = new Map(),
    prefix = "/__qa__/nested/upload-729/";
  const server = http.createServer((req, res) => {
    let name;
    try {
      name = decodeURIComponent(new URL(req.url, "http://local").pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (shells.has(name)) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Permissions-Policy", "fullscreen=()");
      res.setHeader("Cache-Control", "no-store");
      res.end(shells.get(name));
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
    registerShell(id, html) {
      const route = "/__qa__/host/" + id + ".html";
      shells.set(route, html);
      return route;
    },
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
export async function browserQuality({
  runtime,
  reportDir,
  adapter,
  viewports = [
    { width: 390, height: 844 },
    { width: 820, height: 1180 },
  ],
  browser = {},
  layout = {},
  trace = true,
  mediaLifecycle = { mode: "observe" },
  hostContainers = ["direct"],
  previewPage = false,
}) {
  if (
    mediaLifecycle.mode !== "observe" &&
    browser.args?.includes("--autoplay-policy=no-user-gesture-required")
  )
    throw Error("Strict media lifecycle checks cannot relax autoplay policy");
  const hosts = resolveHostContainers(hostContainers),
    runtimeBefore = previewPage ? runtimeDigest(runtime) : null;
  if (hosts.some((host) => host.official) && !previewPage)
    throw Error(
      "Official preview code requires previewPage:true; a synthetic shell cannot substitute for it",
    );
  fs.mkdirSync(reportDir, { recursive: true });
  const served = previewPage
      ? createPreviewServer({ runtimes: [{ runtime }], port: 0 })
      : nestedServer(runtime),
    serverBase = await served.start(),
    base = previewPage ? serverBase + "app/0/" : serverBase,
    pw = playwright(),
    runs = [];
  let instance;
  try {
    instance = await pw.chromium.launch({ headless: true, ...browser });
    for (const viewport of viewports)
      for (const host of hosts) {
        const geometry = hostGeometry(
            host,
            previewPage &&
              ((host.profile ?? host.id) === "creator-preview" ||
                (host.official && !host.device))
              ? { width: 300, height: 650 }
              : viewport,
          ),
          tag =
            viewport.width +
            "x" +
            viewport.height +
            (host.id === "direct" ? "" : "-" + host.id),
          context = await instance.newContext({
            viewport,
            screen: viewport,
            deviceScaleFactor: 1,
            isMobile: true,
            hasTouch: true,
          });
        let cdp,
          page,
          outerPage,
          applicationElement,
          previewPageUrl = null,
          startup = null,
          environment = null,
          runBase = base,
          officialPreview = null,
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
          outerPage = await context.newPage();
          page = outerPage;
          page.setDefaultTimeout(15000);
          await page.addInitScript(instrumentStartup, {
            includeFrames: previewPage || host.kind === "iframe",
          });
          await page.addInitScript(instrument);
          await page.addInitScript(instrumentCanvasText);
          await page.addInitScript(instrumentMediaLifecycle, mediaLifecycle);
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
            findings.push(
              issue("CPU_PROFILE_UNAVAILABLE", "review", e.message),
            );
          }
          const project = await import(pathToFileURL(adapter).href),
            entry = base + (project.query ?? "");
          if (previewPage) {
            const small = Math.min(viewport.width, viewport.height),
              large = Math.max(viewport.width, viewport.height),
              orientation =
                viewport.width > viewport.height ? "landscape" : "portrait";
            const overrides = Object.fromEntries(
              ["topBarPx", "bottomBarPx", "frameWidth", "frameHeight"]
                .filter((key) => host[key] !== undefined)
                .map((key) => [key, host[key]]),
            );
            previewPageUrl =
              serverBase +
              "?" +
              new URLSearchParams({
                app: "0",
                mode: host.profile ?? host.id,
                size: small + "x" + large,
                orientation,
                entryQuery: project.query ?? "",
                ...overrides,
              });
            await outerPage.goto(previewPageUrl, {
              waitUntil: "domcontentloaded",
            });
            await outerPage.waitForFunction(
              () => !!document.querySelector("#preview")?.getAttribute("src"),
            );
            const viewer = await outerPage
              .locator("#preview")
              .elementHandle()
              .then((handle) => handle.contentFrame());
            if (!viewer)
              throw Error("Preview page did not create an application frame");
            let frame = viewer;
            applicationElement = outerPage.locator("#preview");
            if (host.kind === "iframe") {
              const workSelector = host.official
                ? "iframe.app-preview-phone__iframe"
                : "#qa-work";
              await viewer.waitForSelector(workSelector);
              frame = await viewer
                .locator(workSelector)
                .elementHandle()
                .then((handle) => handle.contentFrame());
              applicationElement = outerPage
                .frameLocator("#preview")
                .locator(workSelector);
            }
            if (!frame) throw Error("Application preview frame unavailable");
            await frame.waitForLoadState("domcontentloaded");
            page = framePageFacade(frame, outerPage, geometry);
            if (host.official) {
              runBase = frame.url().split("?")[0];
              const metadata = await fetch(
                serverBase + "api/official-runtime",
              ).then((r) => r.json());
              officialPreview = {
                revision: metadata.revision,
                sources: metadata.sources,
                entry: metadata.entry,
                component: "AppPreviewPanel",
                transport: "upstream-service-worker",
                localOnly: true,
              };
            }
          } else if (host.kind === "iframe") {
            const shell = served.registerShell(
              tag,
              hostShellHtml(host, geometry, entry),
            );
            await outerPage.goto(new URL(shell, base).href, {
              waitUntil: "domcontentloaded",
            });
            const frame = await outerPage
              .locator("#qa-work")
              .elementHandle()
              .then((handle) => handle.contentFrame());
            if (!frame) throw Error("Application host frame unavailable");
            page = framePageFacade(frame, outerPage, geometry);
            applicationElement = outerPage.locator("#qa-work");
          } else await page.goto(entry, { waitUntil: "domcontentloaded" });
          await project.ready?.(page, {
            markStartup: (name) =>
              page.evaluate((value) => window.__qaMarkStartup(value), name),
          });
          startup = await page.evaluate(
            (ready) => window.__qaFinishStartup(ready),
            typeof project.ready === "function",
          );
          environment = await page.evaluate(() => ({
            viewport: { width: innerWidth, height: innerHeight },
            screen: { width: screen.width, height: screen.height },
            embedded: top !== self,
            fullscreenEnabled: document.fullscreenEnabled,
            visualViewport: visualViewport
              ? {
                  width: visualViewport.width,
                  height: visualViewport.height,
                  offsetTop: visualViewport.offsetTop,
                  offsetLeft: visualViewport.offsetLeft,
                }
              : null,
            userAgent: navigator.userAgent,
            versionMatch:
              navigator.userAgent.match(/Chrome\/(\d+)/)?.[1] ?? null,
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
          if (
            host.kind === "iframe" &&
            (environment.viewport.width !== geometry.application.width ||
              environment.viewport.height !== geometry.application.height)
          )
            findings.push(
              issue(
                "HOST_VIEWPORT_MISMATCH",
                "error",
                "Application viewport differs from declared host content area",
                {
                  expected: geometry.application,
                  actual: environment.viewport,
                  host: host.id,
                },
              ),
            );
          if (
            host.kind === "iframe" &&
            !host.official &&
            environment.fullscreenEnabled !== false
          )
            findings.push(
              issue(
                "HOST_FULLSCREEN_RESTRICTION_UNVERIFIED",
                "review",
                "Browser did not confirm fullscreen denied in host stress condition",
                { host: host.id },
              ),
            );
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
                longTasks: after.longTasks.filter(
                  (t) => t.start >= before.time,
                ),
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
                tag +
                "-" +
                String(checkpoints.length).padStart(2, "0") +
                ".png";
            visual.findings.push(...canvas.findings);
            await outerPage.screenshot({
              path: path.join(reportDir, filename),
            });
            const applicationScreenshot = applicationElement
              ? filename.replace(".png", "-app.png")
              : filename;
            if (applicationElement)
              await applicationElement.screenshot({
                path: path.join(reportDir, applicationScreenshot),
              });
            let axe = { status: "not-run" };
            try {
              if (!(await page.evaluate(() => !!window.axe)))
                await page.addScriptTag({
                  path: qaDependencyPath("axe-core", "axe.min.js"),
                });
              const axeResult = await page.evaluate(async () => {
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
              });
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
              applicationScreenshot,
              hostContainer: host.id,
              applicationViewport: environment.viewport,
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
              await scenario.run({
                page,
                checkpoint,
                base: runBase,
                viewport: environment.viewport,
                outerViewport: viewport,
                hostContainer: host,
                findings,
              });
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
          if (
            host.official &&
            !new URL(page.url()).pathname.startsWith("/__zip_preview__/")
          )
            findings.push(
              issue(
                "OFFICIAL_PREVIEW_ESCAPED",
                "error",
                "Scenario navigated outside the official ZIP preview session",
              ),
            );
          const media = await page.evaluate(() =>
            window.__qaMediaLifecycle.read(),
          );
          findings.push(...inspectMediaLifecycle(media));
          if (
            browser.args?.includes("--autoplay-policy=no-user-gesture-required")
          )
            findings.push(
              issue(
                "AUTOPLAY_POLICY_RELAXED",
                "review",
                "Playback observations with relaxed autoplay are not lifecycle acceptance.",
              ),
            );
          findings.push(
            ...errors.map((detail) => issue("BROWSER_ERROR", "error", detail)),
          );
          runs.push({
            viewport,
            previewPageUrl,
            previewPageUsed: previewPage,
            officialPreview,
            applicationViewport: environment.viewport,
            hostContainer: {
              ...host,
              geometry,
              simulation: !host.official,
              officialPreviewCodeUsed: !!host.official,
            },
            environment,
            startup,
            mediaLifecycle: media,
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
            previewPageUrl,
            previewPageUsed: previewPage,
            officialPreview,
            hostContainer: {
              ...host,
              geometry,
              simulation: !host.official,
              officialPreviewCodeUsed: !!officialPreview,
            },
            environment,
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
  let runtimeStable = null;
  if (previewPage) {
    try {
      runtimeStable = runtimeBefore === runtimeDigest(runtime);
    } catch {
      runtimeStable = false;
    }
    if (!runtimeStable)
      for (const run of runs)
        run.findings.push(
          issue(
            "QA_RUNTIME_CHANGED",
            "error",
            "Runtime files changed during interactive preview QA; rebuild and rerun before accepting the result.",
          ),
        );
  }
  return {
    runs,
    runtimeStable,
    scope:
      "Desktop touch simulation including explicitly selected host envelopes; shell and application dimensions recorded separately. Fullscreen-denied iframe is a stress condition, not proof of native-client policy. CPU includes QA instrumentation; no native-client or physical-device certification.",
    previewPageUsed: previewPage,
    deploymentPrefix: previewPage ? "/app/0/" : served.prefix,
  };
}
