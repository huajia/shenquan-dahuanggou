import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { readProject } from "./engine.mjs";
import {
  hostContainerProfiles,
  resolveHostContainers,
  hostGeometry,
  hostShellHtml,
} from "./qa/host-container.mjs";
import { packagePolicy } from "./release-audit.mjs";
import { previewHostOverrides } from "./preview-ui/devices.mjs";
import {
  officialRuntimeDirectory,
  readOfficialPreview,
  syncOfficialPreview,
} from "./official-preview-runtime.mjs";
import { previewInput } from "./qa/preview-input.mjs";

const previewLimits = {
  maxUnpackedBytes: 50_000_000,
  maxFiles: 500,
  maxBytes: 20_000_000,
};
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};
const escape = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
function runtimeEntry(configPath) {
  const { root, config } = readProject(configPath),
    runtime = fs.realpathSync(path.resolve(root, config.runtime));
  if (
    !runtime.startsWith(root + path.sep) ||
    !fs.existsSync(path.join(runtime, "index.html"))
  )
    throw Error("Build the declared runtime before opening preview");
  const html = fs.readFileSync(path.join(runtime, "index.html"), "utf8"),
    title =
      html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim() ||
      path.basename(root);
  return {
    runtime,
    title,
    project: configPath,
    target: config.target ?? "browser",
  };
}
export function inspectPreviewPackage(runtime) {
  let unpackedBytes = 0,
    fileCount = 0;
  const issues = [];
  function walk(dir, relative = "") {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = path.posix.join(relative, entry.name),
        abs = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        issues.push({ code: "SYMLINK", file: rel });
        continue;
      }
      if (entry.isDirectory()) walk(abs, rel);
      else if (entry.isFile()) {
        fileCount++;
        unpackedBytes += fs.statSync(abs).size;
        if (
          !packagePolicy.official.allowedExtensions.includes(
            path.extname(rel).toLowerCase(),
          )
        )
          issues.push({ code: "UNSUPPORTED_EXTENSION", file: rel });
      }
    }
  }
  walk(runtime);
  if (unpackedBytes > previewLimits.maxUnpackedBytes)
    issues.push({
      code: "UNPACKED_SIZE_LIMIT",
      actual: unpackedBytes,
      limit: previewLimits.maxUnpackedBytes,
    });
  if (fileCount > previewLimits.maxFiles)
    issues.push({
      code: "FILE_COUNT_LIMIT",
      actual: fileCount,
      limit: previewLimits.maxFiles,
    });
  return {
    unpackedBytes,
    fileCount,
    maxUnpackedBytes: previewLimits.maxUnpackedBytes,
    maxFiles: previewLimits.maxFiles,
    issues,
    zipBytes: null,
    maxZipBytes: previewLimits.maxBytes,
    scope:
      "Fast local file-count, unpacked-byte and extension inspection. ZIP size, complete release audit and real native-client restrictions require separate verification.",
  };
}
// Delivered only by this loopback developer server; never writes runtime files.
function monitorScript() {
  const send = (type, data) =>
    parent.postMessage({ enginePreview: true, type, ...data }, location.origin);
  addEventListener(
    "error",
    (event) =>
      send("error", {
        message: event.message || "资源加载失败",
        file: event.filename || event.target?.src || event.target?.href || "",
        line: event.lineno || null,
      }),
    true,
  );
  addEventListener("unhandledrejection", (event) =>
    send("error", {
      message: String(event.reason?.message ?? event.reason),
      file: "",
    }),
  );
  addEventListener(
    "DOMContentLoaded",
    () =>
      send("document-ready", {
        width: innerWidth,
        height: innerHeight,
        fullscreenEnabled: document.fullscreenEnabled,
        elapsedMs: performance.now(),
      }),
    { once: true },
  );
  addEventListener("resize", () =>
    send("resize", { width: innerWidth, height: innerHeight }),
  );
}
const monitor = "<script>(" + monitorScript.toString() + ")();</script>";
function injectMonitor(html) {
  const head = /<head\b[^>]*>/i.exec(html);
  if (head)
    return (
      html.slice(0, head.index + head[0].length) +
      monitor +
      html.slice(head.index + head[0].length)
    );
  const insertion = /<(?:meta|title|script|body)\b/i.exec(html);
  return insertion
    ? html.slice(0, insertion.index) + monitor + html.slice(insertion.index)
    : monitor + html;
}
function humanShell(profile, geometry, entry, title) {
  let html = hostShellHtml(profile, geometry, entry);
  const header =
    profile.id === "creator-preview"
      ? `<div class="status"><span>9:41</span><span>▰ ◒ ▰</span></div><div class="app-title"><span>${escape(title)}</span><button id="reload" title="刷新应用">↻ 刷新</button></div>`
      : `<span class="avatar">✦</span><div class="share-copy"><b>${escape(title)}</b><small>邀请你体验互动应用</small></div><span class="share-label">分享页预览</span>`;
  html = html
    .replace("平台顶部保留区 · QA模拟", header)
    .replace(
      "</style>",
      `.bar{box-sizing:border-box;justify-content:flex-start;padding:0 12px;gap:10px;font-size:12px}.status{position:absolute;top:9px;left:16px;right:16px;display:flex;justify-content:space-between;font-size:10px;color:#222}.app-title{margin-top:21px;width:100%;display:flex;justify-content:center;align-items:center;position:relative;color:#252e32}.app-title button{position:absolute;right:0;border:0;background:transparent;color:#6b757c;font-size:10px;cursor:pointer}.avatar{display:grid;place-items:center;width:32px;height:32px;border-radius:50%;background:#e6f6ec;color:#368453;font-size:21px}.share-copy{min-width:0;flex:1}.share-copy b,.share-copy small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.share-copy small{font-size:10px;color:#80868a;margin-top:4px}.share-label{font-size:10px;border-radius:20px;background:#e8f7ed;color:#209650;padding:7px 10px}</style>`,
    );
  const relay = `<script>addEventListener('message',event=>{if(event.origin===location.origin&&event.source===document.querySelector('iframe').contentWindow&&event.data?.enginePreview)parent.postMessage(event.data,location.origin)});document.querySelector('#reload')?.addEventListener('click',()=>{const frame=document.querySelector('iframe');frame.src=frame.src});</script>`;
  return html.replace("</html>", relay + "</html>");
}
export function createPreviewServer({
  projects = [],
  runtimes = [],
  port = 4178,
} = {}) {
  if (!projects.length && !runtimes.length)
    throw Error("Declare at least one --project workflow or QA runtime");
  const entries = [
      ...projects.map(runtimeEntry),
      ...runtimes.map((entry) => {
        const runtime = fs.realpathSync(entry.runtime);
        if (
          !fs.statSync(runtime).isDirectory() ||
          !fs.existsSync(path.join(runtime, "index.html"))
        )
          throw Error("Missing QA runtime index");
        return { runtime, title: entry.title ?? "应用验收预览" };
      }),
    ],
    uiRoot = fileURLToPath(new URL("./preview-ui/", import.meta.url));
  const config = {
    defaultMode:
      entries[0].target === "browser" ? "direct" : "official-preview",
    apps: entries.map((entry, id) => ({ id, title: entry.title })),
    modes: Object.values(hostContainerProfiles).map(({ id, title }) => ({
      id,
      title,
    })),
    limits: {
      unpackedBytes: previewLimits.maxUnpackedBytes,
      files: previewLimits.maxFiles,
      zipBytes: previewLimits.maxBytes,
    },
  };
  function json(res, data, status = 200) {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(data));
  }
  let officialManifest = null,
    officialReady = null;
  const ensureOfficial = () =>
    (officialReady ??= Promise.resolve().then(
      async () =>
        (officialManifest =
          readOfficialPreview() ?? (await syncOfficialPreview())),
    ));
  const server = http.createServer(async (req, res) => {
    try {
      if (!["GET", "HEAD"].includes(req.method)) {
        res.writeHead(405).end();
        return;
      }
      const url = new URL(req.url, "http://local");
      if (
        url.pathname === "/official" ||
        url.pathname === "/api/official-runtime" ||
        url.pathname === "/sw-zip-preview.js" ||
        url.pathname.startsWith("/official-runtime/")
      )
        await ensureOfficial();
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (url.pathname === "/api/config") {
        json(res, config);
        return;
      }
      const id = Number(url.searchParams.get("app") ?? 0),
        entry = entries[id];
      if (url.pathname === "/api/official-runtime") {
        if (!officialManifest)
          throw Error("Official preview runtime not available");
        json(res, officialManifest);
        return;
      }
      if (url.pathname === "/api/preview-input") {
        if (!entry) throw Error("Unknown application");
        const input = previewInput(entry.runtime);
        res.writeHead(200, {
          "Content-Type": "application/zip",
          "Content-Length": input.bytes.length,
          "X-Preview-Sha256": input.sha256,
        });
        res.end(req.method === "HEAD" ? undefined : input.bytes);
        return;
      }
      if (
        url.pathname === "/sw-zip-preview.js" ||
        url.pathname.startsWith("/official-runtime/")
      ) {
        if (!officialManifest)
          throw Error(
            "Official preview source is unavailable; no simulated fallback",
          );
        const relative =
            url.pathname === "/sw-zip-preview.js"
              ? "sw-zip-preview.js"
              : url.pathname.slice("/official-runtime/".length),
          name =
            relative === "entry.js"
              ? officialManifest.entry
              : officialManifest.files.some((f) => f.file === relative)
                ? relative
                : "modules/" + relative;
        if (!officialManifest.files.some((f) => f.file === name))
          throw Error("Unknown official preview dependency");
        const full = path.join(officialRuntimeDirectory, name);
        res.setHeader(
          "Content-Type",
          mime[path.extname(full)] ?? "application/octet-stream",
        );
        if (name === "sw-zip-preview.js")
          res.setHeader("Service-Worker-Allowed", "/");
        res.end(req.method === "HEAD" ? undefined : fs.readFileSync(full));
        return;
      }
      if (url.pathname === "/api/package") {
        if (!entry) {
          json(res, { error: "Unknown application" }, 404);
          return;
        }
        json(res, inspectPreviewPackage(entry.runtime));
        return;
      }
      if (url.pathname === "/host") {
        if (!entry) throw Error("Unknown application");
        const mode = url.searchParams.get("mode") ?? "creator-preview",
          profile = resolveHostContainers([
            { profile: mode, ...previewHostOverrides(url.searchParams) },
          ])[0];
        const width = Number(url.searchParams.get("width") ?? 390),
          height = Number(url.searchParams.get("height") ?? 844);
        if (
          !Number.isInteger(width) ||
          !Number.isInteger(height) ||
          width < 240 ||
          height < 240 ||
          width > 2048 ||
          height > 2048
        )
          throw Error(
            "Preview dimensions must be integers between 240 and 2048",
          );
        const geometry = hostGeometry(profile, { width, height }),
          query = url.searchParams.get("entryQuery") ?? "";
        if (query && !query.startsWith("?"))
          throw Error("Entry query must begin with ?");
        const target = "/app/" + id + "/index.html" + query;
        res.setHeader("Content-Type", mime[".html"]);
        res.setHeader("Permissions-Policy", "fullscreen=()");
        res.end(humanShell(profile, geometry, target, entry.title));
        return;
      }
      const appMatch = /^\/app\/(\d+)\/(.*)$/.exec(url.pathname);
      let file;
      if (appMatch) {
        const app = entries[Number(appMatch[1])];
        if (!app) {
          res.writeHead(404).end();
          return;
        }
        const relative = decodeURIComponent(appMatch[2] || "index.html");
        if (
          relative
            .split(/[\\/]/)
            .some((part) => ["..", ".git", "node_modules"].includes(part)) ||
          relative.includes("\0")
        ) {
          res.writeHead(403).end();
          return;
        }
        file = path.resolve(app.runtime, relative);
        if (!file.startsWith(app.runtime + path.sep)) {
          res.writeHead(403).end();
          return;
        }
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
          res.writeHead(404).end();
          return;
        }
        if (!fs.realpathSync(file).startsWith(app.runtime + path.sep)) {
          res.writeHead(403).end();
          return;
        }
      } else {
        const uiFiles = {
          "/": "index.html",
          "/app.mjs": "app.mjs",
          "/devices.mjs": "devices.mjs",
          "/styles.css": "styles.css",
          "/official": "official.html",
          "/official.mjs": "official.mjs",
        };
        if (!uiFiles[url.pathname]) {
          res.writeHead(404).end();
          return;
        }
        file = path.join(uiRoot, uiFiles[url.pathname]);
      }
      const ext = path.extname(file).toLowerCase();
      res.setHeader("Content-Type", mime[ext] ?? "application/octet-stream");
      if (appMatch && ext === ".html") {
        const content = injectMonitor(fs.readFileSync(file, "utf8"));
        res.setHeader("Content-Length", Buffer.byteLength(content));
        res.writeHead(200);
        res.end(req.method === "HEAD" ? undefined : content);
        return;
      }
      const size = fs.statSync(file).size,
        range = req.headers.range;
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        let start = match?.[1] ? Number(match[1]) : 0,
          end = match?.[2] ? Number(match[2]) : size - 1;
        if (match && !match[1] && match[2]) {
          start = Math.max(0, size - Number(match[2]));
          end = size - 1;
        }
        if (
          !match ||
          start >= size ||
          end < start ||
          !Number.isSafeInteger(start) ||
          !Number.isSafeInteger(end)
        ) {
          res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
          return;
        }
        end = Math.min(end, size - 1);
        res.writeHead(206, {
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes ${start}-${end}/${size}`,
          "Content-Length": end - start + 1,
        });
        if (req.method === "HEAD") res.end();
        else
          fs.createReadStream(file, { start, end })
            .on("error", () => res.destroy())
            .pipe(res);
        return;
      }
      res.writeHead(200, { "Accept-Ranges": "bytes", "Content-Length": size });
      if (req.method === "HEAD") res.end();
      else
        fs.createReadStream(file)
          .on("error", () => res.destroy())
          .pipe(res);
    } catch (error) {
      json(res, { error: error.message }, 400);
    }
  });
  return {
    server,
    entries,
    async start() {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", resolve);
      });
      return "http://127.0.0.1:" + server.address().port + "/";
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
export function previewOptions(args) {
  const projects = [];
  let port = 4178,
    dryRun = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--project" && args[i + 1])
      projects.push(path.resolve(args[++i]));
    else if (args[i] === "--port" && args[i + 1]) port = Number(args[++i]);
    else if (args[i] === "--dry-run") dryRun = true;
    else
      throw Error(
        "Use: node tools/preview.mjs --project WORKFLOW [--project WORKFLOW] [--port 4178] [--dry-run]",
      );
  }
  if (!projects.length || !Number.isInteger(port) || port < 0 || port > 65535)
    throw Error("At least one project and a valid port are required");
  return { projects, port, dryRun };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const options = previewOptions(process.argv.slice(2)),
      preview = createPreviewServer(options);
    if (options.dryRun)
      console.log(
        JSON.stringify(
          {
            mode: "interactive-preview",
            apps: preview.entries.map(({ title, runtime }) => ({
              title,
              runtime,
            })),
            port: options.port,
            createsZip: false,
            writesRuntime: false,
          },
          null,
          2,
        ),
      );
    else
      console.log(
        JSON.stringify(
          {
            mode: "interactive-preview",
            url: await preview.start(),
            apps: preview.entries.map(({ title }) => title),
            createsZip: false,
          },
          null,
          2,
        ),
      );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
