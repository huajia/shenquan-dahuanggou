import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { qaDependency } from "./qa/dependencies.mjs";

const upstream = "https://creator.iqiyi.com/";
export const officialPreviewRevision = Object.freeze({
  page: upstream + "interactive-app/catalog/create",
  module: upstream + "static/js/index-0b0773cd.js",
  css: upstream + "static/css/index-7d186376.css",
  worker: upstream + "sw-zip-preview.js",
  vue: "https://static.iqiyi.com/vue@2.5.22/dist/vue.js",
  icons: "https://static-s.iqiyi.com/lequ/20261020/iqiyihao-icon-20261020.js",
  header: "https://static-s.iqiyi.com/iqiyihao-preview/interactive-top.png",
  scopeId: "data-v-f90a8140",
});
export const officialRuntimeDirectory = fileURLToPath(
  new URL("../work/official-preview-runtime/", import.meta.url),
);
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const upstreamHashes = Object.freeze({
  "index-0b0773cd.js":
    "7b757c8e10205af92bfc2c893da4c9a06af49ae188d881b0a49af1b5e7323c5d",
  "createAppEntry-bc0d941f.js":
    "f6547699b7e52f7c1e5f1ed9e1ae9766728b26ae63d5c3fb02ea40f219c29974",
  "escape-7b805b2f.js":
    "6f7c4577729d0cc1a9ea1d1a6ad078f1e3952b65727752dc01b88bf524c8b31c",
  "main-0f9fd990.js":
    "046dd3ddc01e032de61d20c9188b50ba720cb30010dec94475d2467ee73de1fa",
  "sw-zip-preview.js":
    "21fb270e4f5f5892c5c16ecaf780f697bf97674fc3568413f0c7e5b9f5a10531",
  "vue.js": "8b8327f7aa4f27ce563006c015760d9fdcd0c89acfb8e489a2c06f33f8453e31",
  "index-7d186376.css":
    "9869c223181abe03c43fb8ae278c13a78eeecefe9143d6a9e22a4fd5a571cb95",
  "iqiyihao-icon-20261020.js":
    "1314632499ac4bc98123d51bd54fe42b8ed6534371d657f7ae346beee7e725df",
  "interactive-top.png":
    "e463570f83419173594801ca4babfcfffbbfadec08014d3869dab3ef61d512d0",
});

// Lexical dependency extraction. Selected declarations are copied byte for
// byte; there is no rewritten validator, decoder, loader, or preview component.
export function freeNames(node) {
  const scopes = [],
    refs = [];
  const scope = (parent, fn = false) => {
    const s = { parent, fn, names: new Set() };
    scopes.push(s);
    return s;
  };
  const root = scope(null, true);
  const binding = (n, s) => {
    if (!n) return;
    if (n.type === "Identifier") s.names.add(n.name);
    else if (n.type === "RestElement") binding(n.argument, s);
    else if (n.type === "AssignmentPattern") {
      binding(n.left, s);
      visit(n.right, s);
    } else if (n.type === "ArrayPattern")
      n.elements.forEach((e) => binding(e, s));
    else if (n.type === "ObjectPattern")
      n.properties.forEach((p) => {
        if (p.type === "RestElement") binding(p.argument, s);
        else {
          if (p.computed) visit(p.key, s);
          binding(p.value, s);
        }
      });
  };
  const visit = (n, s) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) {
      n.forEach((c) => visit(c, s));
      return;
    }
    switch (n.type) {
      case "Identifier":
        refs.push({ name: n.name, scope: s });
        return;
      case "ImportDeclaration":
        n.specifiers.forEach((p) => binding(p.local, s));
        return;
      case "FunctionDeclaration":
        binding(n.id, s); // fall through
      case "FunctionExpression":
      case "ArrowFunctionExpression": {
        const f = scope(s, true);
        binding(n.id, f);
        n.params.forEach((p) => binding(p, f));
        visit(n.body, f);
        return;
      }
      case "VariableDeclaration": {
        let d = s;
        if (n.kind === "var") while (!d.fn && d.parent) d = d.parent;
        for (const v of n.declarations) {
          binding(v.id, d);
          visit(v.init, s);
        }
        return;
      }
      case "BlockStatement":
        visit(n.body, scope(s));
        return;
      case "ForStatement":
      case "ForInStatement":
      case "ForOfStatement": {
        const f = scope(s);
        for (const k of ["init", "left", "right", "test", "update", "body"])
          visit(n[k], f);
        return;
      }
      case "CatchClause": {
        const c = scope(s);
        binding(n.param, c);
        visit(n.body, c);
        return;
      }
      case "MemberExpression":
      case "OptionalMemberExpression":
        visit(n.object, s);
        if (n.computed) visit(n.property, s);
        return;
      case "Property":
      case "MethodDefinition":
      case "PropertyDefinition":
        if (n.computed) visit(n.key, s);
        visit(n.value, s);
        return;
      case "LabeledStatement":
        visit(n.body, s);
        return;
      case "BreakStatement":
      case "ContinueStatement":
      case "MetaProperty":
        return;
      case "ClassDeclaration":
        binding(n.id, s);
        visit(n.superClass, s);
        visit(n.body, s);
        return;
      case "ExportNamedDeclaration":
        visit(n.declaration, s);
        return;
      case "ExportSpecifier":
        return;
    }
    for (const [key, value] of Object.entries(n))
      if (!["type", "start", "end", "loc", "raw", "id", "label"].includes(key))
        visit(value, s);
  };
  visit(node, root);
  return new Set(
    refs
      .filter((r) => {
        for (let s = r.scope; s; s = s.parent)
          if (s.names.has(r.name)) return false;
        return true;
      })
      .map((r) => r.name),
  );
}

export async function syncOfficialPreview({
  directory = officialRuntimeDirectory,
  fetcher = fetch,
} = {}) {
  fs.mkdirSync(directory, { recursive: true });
  fs.mkdirSync(path.join(directory, "modules"), { recursive: true });
  fs.mkdirSync(path.join(directory, "sources"), { recursive: true });
  const parser = qaDependency("acorn"),
    modules = new Map(),
    sources = [];
  const downloadRaw = async (url) => {
    const parsed = new URL(url);
    if (
      !["creator.iqiyi.com", "static.iqiyi.com", "static-s.iqiyi.com"].includes(
        parsed.hostname,
      ) ||
      parsed.protocol !== "https:"
    )
      throw Error("Unexpected official preview dependency origin");
    const response = await fetcher(url, { signal: AbortSignal.timeout(30000) });
    if (!response.ok)
      throw Error(
        "Official preview source unavailable: " +
          parsed.pathname +
          " (" +
          response.status +
          ")",
      );
    const bytes = Buffer.from(await response.arrayBuffer());
    if (sha(bytes) !== upstreamHashes[path.basename(parsed.pathname)])
      throw Error(
        "Official preview upstream revision changed: " + parsed.pathname,
      );
    sources.push({ url, sha256: sha(bytes), bytes: bytes.length });
    fs.writeFileSync(
      path.join(directory, "sources", path.basename(parsed.pathname)),
      bytes,
    );
    return bytes;
  };
  const download = async (url) => (await downloadRaw(url)).toString("utf8");
  const load = async (url) => {
    if (modules.has(url)) return modules.get(url);
    const source = await download(url),
      ast = parser.parse(source, {
        ecmaVersion: "latest",
        sourceType: "module",
      }),
      m = {
        url,
        source,
        ast,
        definitions: new Map(),
        imports: new Map(),
        exports: new Map(),
        selected: new Map(),
        requiredImports: new Map(),
        publicNames: new Set(),
        extra: [],
        effects: [],
      };
    modules.set(url, m);
    const declare = (n) => {
      if (n?.type === "VariableDeclaration")
        for (const d of n.declarations) {
          if (d.id.type !== "Identifier")
            throw Error("Unsupported upstream module binding");
          m.definitions.set(d.id.name, {
            node: { ...n, declarations: [d] },
            order: d.start,
            text: n.kind + " " + source.slice(d.start, d.end) + ";",
          });
        }
      else if (n?.id)
        m.definitions.set(n.id.name, {
          node: n,
          order: n.start,
          text: source.slice(n.start, n.end),
        });
    };
    for (const n of ast.body) {
      if (n.type === "ImportDeclaration")
        for (const p of n.specifiers)
          m.imports.set(p.local.name, {
            url: new URL(n.source.value, url).href,
            name: p.imported?.name ?? "default",
          });
      else if (n.type === "ExportNamedDeclaration") {
        declare(n.declaration);
        for (const p of n.specifiers)
          m.exports.set(p.exported.name, p.local.name);
      } else if (n.type === "ExportDefaultDeclaration") {
        if (n.declaration.type === "Identifier")
          m.exports.set("default", n.declaration.name);
        else throw Error("Unsupported upstream default export");
      } else {
        declare(n);
        if (
          ![
            "VariableDeclaration",
            "FunctionDeclaration",
            "ClassDeclaration",
          ].includes(n.type)
        ) {
          const effect = {
            node: n,
            order: n.start,
            text: source.slice(n.start, n.end),
          };
          m.effects.push(effect);
          const vars = (node) => {
            if (!node || typeof node !== "object") return;
            if (Array.isArray(node)) {
              node.forEach(vars);
              return;
            }
            if (/Function/.test(node.type)) return;
            if (node.type === "VariableDeclaration" && node.kind === "var")
              for (const d of node.declarations)
                if (d.id.type === "Identifier")
                  m.definitions.set(d.id.name, effect);
            for (const v of Object.values(node))
              if (typeof v === "object") vars(v);
          };
          vars(n);
        }
      }
    }
    return m;
  };
  const select = async (m, name) => {
    if (m.selected.has(name) || m.requiredImports.has(name)) return;
    const declaration = m.definitions.get(name);
    if (declaration) {
      m.selected.set(name, declaration);
      for (const dep of freeNames(declaration.node)) await select(m, dep);
      return;
    }
    const imported = m.imports.get(name);
    if (imported) {
      m.requiredImports.set(name, imported);
      const child = await load(imported.url),
        local = child.exports.get(imported.name);
      if (!local) throw Error("Missing upstream export " + imported.name);
      imported.local = local;
      child.publicNames.add(local);
      await select(child, local);
    }
  };
  const main = await load(officialPreviewRevision.module);
  // This revision is intentionally explicit: an upstream update must be reviewed
  // rather than guessed and silently replaced with an in-house implementation.
  for (const name of ["At", "Hr", "ao", "Qn", "Xn"]) {
    if (!main.definitions.has(name))
      throw Error("Official preview revision changed: " + name);
    await select(main, name);
  }
  const upload = [...main.definitions.values()].find(
    (d) =>
      d.node.type === "VariableDeclaration" &&
      d.node.declarations[0].init?.properties?.some(
        (p) => p.key.name === "name" && p.value.value === "ZipUploadField",
      ),
  );
  if (!upload) throw Error("Official ZIP validation component not found");
  const methods = upload.node.declarations[0].init.properties.find(
    (p) => p.key.name === "methods",
  ).value;
  const validation = methods.properties.filter((p) =>
    [
      "validateZipMeta",
      "readFileAsUint8Array",
      "checkZipText",
      "validateZipContent",
    ].includes(p.key.name),
  );
  if (validation.length !== 4)
    throw Error("Official ZIP validation methods changed");
  for (const method of validation)
    for (const dep of freeNames(method)) await select(main, dep);
  const writes = (node) => {
    const result = new Set();
    const target = (n) => {
      while (n?.type === "MemberExpression") n = n.object;
      if (n?.type === "Identifier") result.add(n.name);
    };
    const walk = (n) => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) {
        n.forEach(walk);
        return;
      }
      if (/Function/.test(n.type)) return;
      if (n.type === "AssignmentExpression") target(n.left);
      if (n.type === "UpdateExpression") target(n.argument);
      if (
        n.type === "CallExpression" &&
        n.callee.type === "MemberExpression" &&
        ["set", "fill", "push"].includes(n.callee.property.name)
      )
        target(n.callee.object);
      for (const v of Object.values(n)) if (typeof v === "object") walk(v);
    };
    walk(node);
    return result;
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (const m of modules.values())
      for (const effect of m.effects) {
        const key = "@" + effect.order;
        if (m.selected.has(key) || [...m.selected.values()].includes(effect))
          continue;
        const names = freeNames(effect.node);
        if ([...writes(effect.node)].some((n) => m.selected.has(n))) {
          m.selected.set(key, effect);
          for (const dep of names) await select(m, dep);
          changed = true;
        }
      }
  }
  main.extra.push(
    "export const officialValidation={" +
      validation.map((p) => main.source.slice(p.start, p.end)).join(",") +
      "};",
    `export const OfficialPreviewPanel={...ao,render:Qn,staticRenderFns:Xn,_scopeId:${JSON.stringify(officialPreviewRevision.scopeId)}};`,
    "export {At as fromEntries,Hr as fromFile};",
  );
  const extracted = [];
  for (const m of modules.values()) {
    const imports = [...m.requiredImports].map(
      ([name, i]) =>
        "import{" +
        i.local +
        " as " +
        name +
        "}from " +
        JSON.stringify("./" + path.basename(new URL(i.url).pathname)) +
        ";",
    );
    const text = [
      ...imports,
      ...[...new Set(m.selected.values())]
        .sort((a, b) => a.order - b.order)
        .map((d) => d.text),
      ...m.extra,
      m.publicNames.size ? "export{" + [...m.publicNames].join(",") + "};" : "",
    ].join("\n");
    const file = "modules/" + path.basename(new URL(m.url).pathname);
    fs.writeFileSync(path.join(directory, file), text);
    extracted.push({
      file,
      sha256: sha(text),
      bytes: Buffer.byteLength(text),
      upstream: m.url,
      declarations: [...m.selected.keys()],
    });
  }
  for (const [key, file] of [
    ["worker", "sw-zip-preview.js"],
    ["vue", "vue.js"],
    ["css", "official-preview.css"],
    ["icons", "icons.js"],
    ["header", "interactive-top.png"],
  ]) {
    let bytes = await downloadRaw(officialPreviewRevision[key]);
    if (key === "css")
      bytes = Buffer.from(
        bytes
          .toString("utf8")
          .replaceAll(
            officialPreviewRevision.header,
            "/official-runtime/interactive-top.png",
          ),
      );
    fs.writeFileSync(path.join(directory, file), bytes);
    extracted.push({
      file,
      sha256: sha(bytes),
      bytes: bytes.length,
      upstream: officialPreviewRevision[key],
      unchanged: key !== "css",
      ...(key === "css"
        ? {
            localChanges:
              "Header image URL points to the same cached upstream image.",
          }
        : {}),
    });
  }
  const manifest = {
    schema: 1,
    revision: officialPreviewRevision,
    sources,
    files: extracted,
    entry:
      "modules/" +
      path.basename(new URL(officialPreviewRevision.module).pathname),
    localChanges:
      "Only dependency selection and module exports; original declarations, Vue render/lifecycle, validator, unzipper and Service Worker are retained. No account/upload/publish code.",
  };
  fs.writeFileSync(
    path.join(directory, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  return manifest;
}

export function readOfficialPreview(directory = officialRuntimeDirectory) {
  const file = path.join(directory, "manifest.json");
  if (!fs.existsSync(file)) return null;
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  if (manifest.revision.module !== officialPreviewRevision.module)
    throw Error("Official preview cache revision differs");
  for (const source of manifest.sources)
    if (
      source.sha256 !==
      upstreamHashes[path.basename(new URL(source.url).pathname)]
    )
      throw Error("Official preview upstream identity mismatch");
  for (const entry of manifest.files) {
    const full = path.resolve(directory, entry.file);
    if (
      !full.startsWith(path.resolve(directory) + path.sep) ||
      sha(fs.readFileSync(full)) !== entry.sha256
    )
      throw Error("Official preview dependency hash mismatch: " + entry.file);
  }
  return manifest;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  syncOfficialPreview()
    .then((m) =>
      console.log(
        JSON.stringify(
          {
            ready: true,
            files: m.files.map((f) => ({ file: f.file, bytes: f.bytes })),
            sources: m.sources,
          },
          null,
          2,
        ),
      ),
    )
    .catch((e) => {
      console.error(e.stack);
      process.exitCode = 1;
    });
