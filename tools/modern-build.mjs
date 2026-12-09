import {
  findDynamicExecution,
  findUnsupportedWorkers,
} from "./dynamic-execution-check.mjs";
import {
  findPlatformCapabilityWarnings,
  capabilitySummary,
  printCapabilityWarnings,
} from "./platform-capability-check.mjs";
import path from "node:path";
import crypto from "node:crypto";
import { encodeZipEntry } from "./zip-entry.mjs";
import { fileURLToPath } from "node:url";
import { projectVariant } from "./project-variant.mjs";
import fs from "node:fs";
import { protectRuntimeText } from "./protected-text.mjs";
import { protectedAudioPlugin } from "./protected-audio.mjs";

// Borrow the readable-source -> esbuild -> safe Terser -> size selection pipeline.
// Bundled code remains executable JS; no eval or program decoder; optional packets contain data only.
export async function compactRuntime({
  esbuild,
  terser,
  root,
  entryPoint,
  targets,
  plugins = [],
  profile = {},
  keepDebugger,
}) {
  const variant = projectVariant(profile, root);
  const audio = protectedAudioPlugin({ root, option: profile.audioProtection });
  const fileImports = {
    name: "local-module-urls",
    setup(build) {
      build.onResolve({ filter: /^file:/ }, (args) => {
        try {
          return { path: fileURLToPath(args.path) };
        } catch (e) {
          return {
            errors: [{ text: "Invalid local module URL: " + e.message }],
          };
        }
      });
    },
  };
  const bundled = await esbuild.build({
    absWorkingDir: root,
    entryPoints: [entryPoint],
    bundle: true,
    write: false,
    format: "iife",
    target: targets,
    supported: { "template-literal": false },
    legalComments: "inline",
    metafile: true,
    plugins: [fileImports, audio.plugin, ...plugins],
  });
  const original = bundled.outputFiles[0].text;
  const originalIssues = [
    ...findDynamicExecution(original, { file: "bundle.js" }),
    ...findUnsupportedWorkers(original, { file: "bundle.js" }),
  ];
  if (originalIssues.length)
    throw Error(
      "Original runtime inspection failed: " + JSON.stringify(originalIssues),
    );
  const protectedText = await protectRuntimeText(original, {
    esbuild,
    root,
    targets,
    option: profile.textProtection ?? false,
    enforceWords: profile.target === "iqiyi",
  });
  const license =
    audio.records.length && !protectedText.report.entries
      ? "/*! @license @noble/ciphers 2.4.0\n" +
        fs.readFileSync(
          new URL("../node_modules/@noble/ciphers/LICENSE", import.meta.url),
          "utf8",
        ) +
        "\n*/\n"
      : "";
  const source = license + protectedText.code;
  const es = await esbuild.transform(source, {
    loader: "js",
    target: targets,
    supported: { "template-literal": false },
    minify: true,
    legalComments: "inline",
  });
  const hasInteractionSurface = Object.keys(bundled.metafile.inputs).some(
    (name) => /(?:^|[\\/])interaction-surface\.mjs$/.test(name),
  );
  const options = {
    compress: {
      passes: 4,
      drop_debugger: !(keepDebugger ?? hasInteractionSurface),
      unsafe: false,
      pure_getters: false,
    },
    mangle: variant.mangle,
    format: { comments: /@license|@preserve|copyright|^!/i },
  };
  const candidates = [
    { name: "esbuild", code: es.code, eligible: variant.mode === "size" },
  ];
  for (const [name, text] of [
    ["terser", source],
    ["esbuild-terser", es.code],
  ]) {
    const result = await terser.minify(text, options);
    if (!result.code) throw Error("Empty runtime from " + name);
    candidates.push({ name, code: result.code, eligible: true });
  }
  for (const item of candidates) {
    const bytes = Buffer.from(item.code);
    item.bytes = bytes.length;
    item.zipPayloadBytes = encodeZipEntry(bytes).data.length;
  }
  candidates.sort(
    (a, b) => a.zipPayloadBytes - b.zipPayloadBytes || a.bytes - b.bytes,
  );
  const selected = candidates.find((c) => c.eligible);
  const unsupported = findUnsupportedWorkers(selected.code, {
    file: "bundle.js",
  });
  if (unsupported.length)
    throw Error("目标平台不支持 Worker: " + JSON.stringify(unsupported));
  const dynamic = findDynamicExecution(selected.code, { file: "bundle.js" });
  if (dynamic.length)
    throw Error(
      "Dynamic JavaScript execution rejected in final bundle: " +
        JSON.stringify(dynamic),
    );
  const included = Object.entries(bundled.metafile.outputs).flatMap(([, out]) =>
    Object.entries(out.inputs)
      .filter(([, value]) => value.bytesInOutput > 0)
      .map(([file, value]) => ({ file, bytes: value.bytesInOutput })),
  );
  const capabilityWarnings =
      profile.target === "iqiyi"
        ? findPlatformCapabilityWarnings(selected.code, { file: "bundle.js" })
        : [],
    sourceWarnings = [],
    sourceInspectionSkipped = [];
  if (profile.target === "iqiyi")
    for (const { file } of included) {
      const absolute = path.resolve(root, file);
      if (!/\.(?:js|mjs|cjs)$/i.test(file) || !fs.existsSync(absolute)) {
        sourceInspectionSkipped.push(file);
        continue;
      }
      sourceWarnings.push(
        ...findPlatformCapabilityWarnings(fs.readFileSync(absolute, "utf8"), {
          file: absolute,
        }),
      );
    }
  printCapabilityWarnings(
    sourceWarnings.length ? sourceWarnings : capabilityWarnings,
  );
  const platformCapabilities =
    profile.target === "iqiyi"
      ? {
          enabled: true,
          ...capabilitySummary(capabilityWarnings),
          warnings: capabilityWarnings,
          sourceWarnings,
          sourceInspectionSkipped,
          sourceInspectionScope:
            "Included original JS files for navigation; may contain tree-shaken branches. Final selected bundle warnings describe emitted code.",
        }
      : { enabled: false, target: "browser", warnings: [] };
  return {
    code: selected.code,
    files: audio.outputs,
    report: {
      platformCapabilities,
      textProtection: protectedText.report,
      audioProtection: {
        enabled: audio.records.length > 0,
        algorithm: "AES-256-GCM",
        encoding: "Base64",
        sources: audio.records,
        videoProtected: false,
        keyIsPublic: true,
      },
      variant: {
        mode: variant.mode,
        project: variant.id,
        reproducible: !protectedText.report.entries && !audio.records.length,
      },
      esbuild: esbuild.version,
      terserPasses: 4,
      unsafe: false,
      propertiesMangled: false,
      noRuntimeEvalOrProgramDecoder: true,
      dynamicExecutionCheck: {
        passed: true,
        parser: "acorn",
        scope:
          "Final selected JavaScript bundle; complete runtime files are checked again by release-audit",
      },
      selected: selected.name,
      bundledBytes: Buffer.byteLength(source),
      candidates: candidates.map(
        ({ name, code, eligible, bytes, zipPayloadBytes }) => ({
          name,
          eligible,
          bytes,
          zipPayloadBytes,
          sha256: crypto.createHash("sha256").update(code).digest("hex"),
        }),
      ),
      included,
      inputs: bundled.metafile.inputs,
    },
  };
}
