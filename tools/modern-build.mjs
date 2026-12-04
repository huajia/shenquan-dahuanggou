import {
  findDynamicExecution,
  findUnsupportedWorkers,
} from "./dynamic-execution-check.mjs";
import crypto from "node:crypto";
import { encodeZipEntry } from "./zip-entry.mjs";
import { fileURLToPath } from "node:url";
import { projectVariant } from "./project-variant.mjs";

// Borrow the readable-source -> esbuild -> safe Terser -> size selection pipeline.
// Bundled code remains executable JS; no eval, program packet or runtime decoder.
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
    legalComments: "inline",
    metafile: true,
    plugins: [fileImports, ...plugins],
  });
  const source = bundled.outputFiles[0].text;
  const es = await esbuild.transform(source, {
    loader: "js",
    target: targets,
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
  return {
    code: selected.code,
    report: {
      variant: { mode: variant.mode, project: variant.id, reproducible: true },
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
