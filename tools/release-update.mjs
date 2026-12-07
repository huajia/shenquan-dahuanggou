import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createRequire } from "node:module";
import { projectVariant } from "./project-variant.mjs";
import { validRelease } from "../src/release-monitor.mjs";
const require = createRequire(import.meta.url);
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
function inside(root, relative) {
  const absolute = path.resolve(root, relative);
  if (!absolute.startsWith(path.resolve(root) + path.sep))
    throw Error("Release path outside work");
  if (fs.existsSync(absolute) && fs.realpathSync(absolute) !== absolute)
    throw Error("Linked release path");
  return absolute;
}
export function planVersionedAssets({
  root,
  include = ["assets"],
  exclude = [],
} = {}) {
  root = fs.realpathSync(root);
  const files = [],
    map = {},
    names = new Set(),
    excluded = exclude.map((item) => inside(root, item));
  function walk(file) {
    if (
      excluded.some((item) => file === item || file.startsWith(item + path.sep))
    )
      return;
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) throw Error("Linked versioned resource");
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(file)) walk(path.join(file, name));
      return;
    }
    if (!stat.isFile()) throw Error("Invalid versioned resource");
    const source = path.relative(root, file).replaceAll("\\", "/"),
      bytes = fs.readFileSync(file),
      hash = sha(bytes),
      ext = path.posix.extname(source),
      output = source.slice(0, -ext.length) + "." + hash.slice(0, 16) + ext;
    if (!ext || names.has(output))
      throw Error("Invalid or colliding versioned resource");
    names.add(output);
    map[source] = output;
    files.push({ source, file: output, bytes: bytes.length, sha256: hash });
  }
  for (const name of include) walk(inside(root, name));
  return { root, map, files };
}
export function copyVersionedAssets(plan, destination) {
  for (const file of plan.files) {
    const source = inside(plan.root, file.source),
      bytes = fs.readFileSync(source);
    if (sha(bytes) !== file.sha256)
      throw Error("Resource changed during build: " + file.source);
    const target = inside(destination, file.file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes, { flag: "wx" });
  }
}
export function rewriteAssetReferences(source, map, { kind = "html" } = {}) {
  const replace = (value) => {
    const parts = value.match(/^([^?#]*)([?#].*)?$/);
    if (!parts) return value;
    const name = parts[1].replace(/^\.\//, "");
    return map[name] ? "./" + map[name] + (parts[2] ?? "") : value;
  };
  let text = source.replace(
    /url\(\s*(['"]?)([^'"()\s]+)\1\s*\)/g,
    (_, quote, value) => "url(" + quote + replace(value) + quote + ")",
  );
  if (kind === "html")
    text = text.replace(
      /\b(src|href|poster)=(['"])(.*?)\2/g,
      (_, attribute, quote, value) =>
        attribute + "=" + quote + replace(value) + quote,
    );
  return text;
}
export function finalizeReleaseUpdate({
  root,
  project,
  buildInfo,
  script = "app.js",
  stylesheet = "styles.css",
  assetMap = {},
}) {
  const rename = (name) => {
    const original = inside(root, name),
      bytes = fs.readFileSync(original),
      hash = sha(bytes),
      ext = path.extname(name),
      file = name.slice(0, -ext.length) + "." + hash.slice(0, 16) + ext,
      target = inside(root, file);
    if (fs.existsSync(target)) throw Error("Release target already exists");
    fs.renameSync(original, target);
    return { file, bytes: bytes.length, sha256: hash };
  };
  const styleFile = inside(root, stylesheet);
  fs.writeFileSync(
    styleFile,
    rewriteAssetReferences(fs.readFileSync(styleFile, "utf8"), assetMap, {
      kind: "css",
    }),
  );
  const entry = rename(script),
    style = rename(stylesheet),
    index = inside(root, "index.html");
  fs.writeFileSync(
    index,
    rewriteAssetReferences(fs.readFileSync(index, "utf8"), {
      ...assetMap,
      [script]: entry.file,
      [stylesheet]: style.file,
    }),
  );
  const descriptor = {
    schema: 1,
    project,
    buildId: buildInfo.id,
    version: buildInfo.version,
    entry: entry.file,
    entryBytes: entry.bytes,
    entrySha256: entry.sha256,
    stylesheet: style.file,
    stylesheetBytes: style.bytes,
    stylesheetSha256: style.sha256,
  };
  fs.writeFileSync(
    inside(root, "release.json"),
    JSON.stringify(descriptor) + "\n",
  );
  return descriptor;
}
export function auditReleaseUpdate(root) {
  const file = inside(root, "release.json");
  if (!fs.existsSync(file)) return [];
  try {
    const info = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!validRelease(info, info.project) || !info.stylesheet)
      throw Error("Invalid release descriptor");
    const entry = fs.readFileSync(inside(root, info.entry)),
      style = fs.readFileSync(inside(root, info.stylesheet)),
      html = fs.readFileSync(inside(root, "index.html"), "utf8");
    if (
      entry.length !== info.entryBytes ||
      sha(entry) !== info.entrySha256 ||
      sha(style) !== info.stylesheetSha256 ||
      !html.includes(info.entry) ||
      !html.includes(info.stylesheet)
    )
      throw Error("Release descriptor does not match current runtime");
    for (const resource of info.resources ?? []) {
      const bytes = fs.readFileSync(inside(root, resource.file));
      if (bytes.length !== resource.bytes || sha(bytes) !== resource.sha256)
        throw Error(
          "Release resource does not match its descriptor: " + resource.file,
        );
    }
    return [];
  } catch (error) {
    return [
      {
        code: "RELEASE_UPDATE_INVALID",
        file: "release.json",
        detail: error.message,
      },
    ];
  }
}
export async function buildBootReleaseGuard({
  esbuild,
  root,
  project,
  buildInfo,
  targets,
}) {
  const module = pathToFileURL(
    fileURLToPath(new URL("../src/release-monitor.mjs", import.meta.url)),
  ).href;
  const contents = `import {createReleaseMonitor} from ${JSON.stringify(module)};
const notice=document.getElementById('update-notice'),copy=document.getElementById('update-copy'),button=document.getElementById('update-reload');
const monitor=createReleaseMonitor({project:${JSON.stringify(project)},buildId:${JSON.stringify(buildInfo.id)},onChange:state=>{if(!notice||!copy||!button)return;notice.hidden=state.status!=='available'&&state.status!=='waiting';copy.textContent='发现新版本，重新载入即可更新。';button.textContent='重新载入';button.disabled=state.status==='waiting';}});
const activate=()=>{void monitor.requestReload();},stop=()=>{monitor.dispose();button?.removeEventListener('click',activate);};
button?.addEventListener('click',activate);document.addEventListener('startup-initialized',stop,{once:true});monitor.start();`;
  const result = await esbuild.build({
    absWorkingDir: root,
    stdin: { contents, resolveDir: root, loader: "js" },
    bundle: true,
    format: "iife",
    write: false,
    target: targets,
    supported: { "template-literal": false },
    plugins: [
      {
        name: "boot-file-imports",
        setup(build) {
          build.onResolve({ filter: /^file:/ }, (args) => ({
            path: fileURLToPath(args.path),
          }));
        },
      },
    ],
  });
  const terser = require("terser"),
    min = await terser.minify(result.outputFiles[0].text, {
      compress: { passes: 2, unsafe: false },
      mangle: projectVariant({ id: project + "-boot" }, root).mangle,
    });
  const code = min.code;
  if (code.includes("</script")) throw Error("Invalid bootstrap inline bytes");
  return code;
}
