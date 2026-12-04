import fs from "node:fs";
import path from "node:path";
// Pixi 8.23.0 provides these actual static interpreters. No runtime source rewriting.
// Entry must also import pixi.js/unsafe-eval (lib/unsafe-eval/init.mjs) before renderer init.
const routes = {
  "rendering/renderers/gl/shader/GenerateShaderSyncCode.mjs": [
    "unsafe-eval/shader/generateShaderSyncPolyfill.mjs",
    "generateShaderSyncPolyfill",
    "generateShaderSyncCode",
  ],
  "rendering/renderers/gl/shader/utils/generateUniformsSync.mjs": [
    "unsafe-eval/uniforms/generateUniformsSyncPolyfill.mjs",
    "generateUniformsSyncPolyfill",
    "generateUniformsSync",
  ],
  "rendering/renderers/gl/shader/utils/createUboSyncSTD40.mjs": [
    "unsafe-eval/ubo/generateUboSyncPolyfill.mjs",
    "generateUboSyncPolyfillSTD40",
    "createUboSyncFunctionSTD40",
  ],
  "rendering/renderers/gpu/shader/utils/createUboSyncFunctionWGSL.mjs": [
    "unsafe-eval/ubo/generateUboSyncPolyfill.mjs",
    "generateUboSyncPolyfillWGSL",
    "createUboSyncFunctionWGSL",
  ],
  "scene/particle-container/shared/utils/generateParticleUpdateFunction.mjs": [
    "unsafe-eval/particle/generateParticleUpdatePolyfill.mjs",
    "generateParticleUpdatePolyfill",
    "generateParticleUpdateFunction",
  ],
};
export function pixiStaticPlugin({ packageRoot } = {}) {
  const root = fs.realpathSync(packageRoot),
    pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  if (pkg.name !== "pixi.js" || pkg.version !== "8.23.0")
    throw Error(
      "Static Pixi adapter verified only for pixi.js 8.23.0; review upstream APIs before adding a version",
    );
  const lib = path.join(root, "lib"),
    probe = "utils/browser/unsafeEvalSupported.mjs",
    init = path.join(lib, "unsafe-eval/init.mjs");
  for (const name of [
    probe,
    ...Object.keys(routes),
    ...Object.values(routes).map((row) => row[0]),
    "unsafe-eval/init.mjs",
  ]) {
    const file = fs.realpathSync(path.join(lib, name));
    if (!file.startsWith(lib + path.sep) || !fs.statSync(file).isFile())
      throw Error("Static Pixi input outside package: " + name);
  }
  let initLoaded = false;
  const replaced = new Set();
  return {
    name: "pixi-upstream-static",
    setup(build) {
      build.onStart(() => {
        initLoaded = false;
        replaced.clear();
      });
      build.onLoad({ filter: /\.mjs$/ }, (args) => {
        if (args.path === init) initLoaded = true;
        const key = path.relative(lib, args.path).replaceAll("\\", "/");
        if (key === probe) {
          replaced.add(key);
          return {
            contents: "export function unsafeEvalSupported(){return false;}",
            loader: "js",
            resolveDir: lib,
          };
        }
        const route = routes[key];
        if (!route) return;
        replaced.add(key);
        const [file, upstream, name] = route;
        return {
          contents:
            "export {" +
            upstream +
            " as " +
            name +
            "} from " +
            JSON.stringify("./" + file) +
            ";",
          loader: "js",
          resolveDir: lib,
        };
      });
      build.onEnd((result) => {
        if (!result.errors.length && replaced.size && !initLoaded)
          return {
            errors: [
              {
                text: "Import pixi.js/unsafe-eval before Pixi renderer initialization; static generator replacements require upstream system installation",
              },
            ],
          };
      });
    },
  };
}
