import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { releaseFingerprint } from "./release-fingerprint.mjs";
import {
  buildBootReleaseGuard,
  auditReleaseUpdate,
} from "./release-update.mjs";
const require = createRequire(import.meta.url),
  sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const relative = (root, file) =>
  path.relative(root, file).replaceAll("\\", "/");
function collect(root, inputs) {
  const rows = [],
    seen = new Set();
  function walk(file) {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) throw Error("Linked release input");
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(file)) walk(path.join(file, name));
      return;
    }
    if (!stat.isFile()) throw Error("Invalid release input");
    const name = relative(root, file);
    if (name.startsWith("../") || path.isAbsolute(name))
      throw Error("Release input outside project");
    if (!seen.has(name)) {
      seen.add(name);
      rows.push({ path: name, bytes: fs.readFileSync(file) });
    }
  }
  for (const input of inputs) walk(path.resolve(root, input));
  return rows;
}
export function writeVersionedRelease({
  directory,
  project,
  buildInfo,
  entry,
  stylesheet,
}) {
  directory = fs.realpathSync(directory);
  const resources = [];
  function walk(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name);
      if (item.isSymbolicLink()) throw Error("Linked release resource");
      if (item.isDirectory()) walk(file);
      else if (item.isFile() && relative(directory, file) !== "release.json") {
        const bytes = fs.readFileSync(file);
        resources.push({
          file: relative(directory, file),
          bytes: bytes.length,
          sha256: sha(bytes),
        });
      }
    }
  }
  walk(directory);
  resources.sort((a, b) => a.file.localeCompare(b.file));
  const script = resources.find((item) => item.file === entry),
    style = resources.find((item) => item.file === stylesheet);
  if (!script || !style) throw Error("Missing versioned entry or stylesheet");
  const descriptor = {
    schema: 1,
    project,
    buildId: buildInfo.id,
    version: buildInfo.version,
    entry,
    entryBytes: script.bytes,
    entrySha256: script.sha256,
    stylesheet,
    stylesheetBytes: style.bytes,
    stylesheetSha256: style.sha256,
    resources,
  };
  fs.writeFileSync(
    path.join(directory, "release.json"),
    JSON.stringify(descriptor) + "\n",
  );
  const issues = auditReleaseUpdate(directory);
  if (issues.length) throw Error(JSON.stringify(issues));
  return descriptor;
}
export function versionedReleasePlugin({ root, project, version, inputs }) {
  let enabled = false,
    buildInfo,
    output,
    entry,
    stylesheet;
  return {
    name: "versioned-release",
    enforce: "post",
    config(_config, environment) {
      enabled = environment.command === "build";
      buildInfo = releaseFingerprint({
        prefix: project,
        version,
        files: collect(root, inputs),
      });
    },
    configResolved(config) {
      output = path.resolve(config.root, config.build.outDir);
    },
    resolveId(id) {
      if (id === "virtual:release-info") return "\0virtual:release-info";
    },
    load(id) {
      if (id === "\0virtual:release-info")
        return (
          "export default " +
          JSON.stringify({ enabled, project, buildId: buildInfo.id, version }) +
          ";"
        );
    },
    generateBundle(_options, bundle) {
      const entries = Object.values(bundle).filter(
        (item) => item.type === "chunk" && item.isEntry,
      );
      if (entries.length !== 1)
        throw Error("Declare one entry for this release adapter");
      entry = entries[0].fileName;
      const styles = Object.values(bundle).filter((item) =>
        item.fileName.endsWith(".css"),
      );
      if (styles.length !== 1)
        throw Error("Declare one stylesheet for this release adapter");
      stylesheet = styles[0].fileName;
    },
    async closeBundle() {
      if (!enabled || !entry || !stylesheet) return;
      const htmlFile = path.join(output, "index.html");
      const boot = await buildBootReleaseGuard({
        esbuild: require("esbuild"),
        root,
        project,
        buildInfo,
        targets: ["chrome110"],
      });
      const html = fs.readFileSync(htmlFile, "utf8");
      if (!html.includes("</body>")) throw Error("Missing release HTML body");
      fs.writeFileSync(
        htmlFile,
        html.replace("</body>", "<script>" + boot + "</script></body>"),
      );
      writeVersionedRelease({
        directory: output,
        project,
        buildInfo,
        entry,
        stylesheet,
      });
    },
  };
}
