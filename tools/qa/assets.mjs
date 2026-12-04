import fs from "node:fs";
import path from "node:path";
import { runtimeFiles } from "../runtime-files.mjs";
import { issue } from "./rules.mjs";
import { qaDependency } from "./dependencies.mjs";
const extension =
  /\.(?:png|jpe?g|webp|gif|svg|m4a|mp3|wav|mp4|woff2?|css|js|mjs|json|xml|txt)(?:[?#].*)?$/i;
export function auditAssetPaths(root) {
  const files = runtimeFiles(root),
    names = new Set(files.map((f) => f.name)),
    folded = new Map(files.map((f) => [f.name.toLowerCase(), f.name])),
    findings = [],
    references = [],
    unresolved = [];
  const parse = qaDependency("acorn").parse;
  function inspect(url, owner, base, kind) {
    if (!url || url.startsWith("#") || /^(?:data|blob):/i.test(url)) return;
    const evidence = { owner, url, kind };
    references.push(evidence);
    if (/^(?:https?:)?\/\//i.test(url)) {
      findings.push(
        issue(
          "ASSET_EXTERNAL",
          "review",
          "Remote asset must be an intentional approved resource",
          evidence,
        ),
      );
      return;
    }
    if (/^[a-z][a-z\d+.-]*:/i.test(url)) {
      findings.push(
        issue("ASSET_SCHEME", "error", "Unsupported asset scheme", evidence),
      );
      return;
    }
    if (url.includes("\\")) {
      findings.push(
        issue(
          "ASSET_BACKSLASH",
          "error",
          "Use URL slashes rather than Windows paths",
          evidence,
        ),
      );
      return;
    }
    if (url.startsWith("/"))
      findings.push(
        issue(
          "ASSET_ROOT_PATH",
          "error",
          "Root-relative path escapes a nested deployment prefix",
          evidence,
        ),
      );
    let decoded;
    try {
      decoded = decodeURIComponent(url.split(/[?#]/)[0]);
    } catch {
      findings.push(
        issue("ASSET_ENCODING", "error", "Invalid URL escape", evidence),
      );
      return;
    }
    const resolved = path.posix.normalize(
      path.posix.join(
        base,
        decoded.replace(/^\//, "") || path.posix.basename(owner),
      ),
    );
    if (resolved === ".." || resolved.startsWith("../"))
      findings.push(
        issue(
          "ASSET_ESCAPE",
          "error",
          "Path leaves runtime directory",
          evidence,
        ),
      );
    else if (!names.has(resolved))
      findings.push(
        issue(
          folded.has(resolved.toLowerCase()) ? "ASSET_CASE" : "ASSET_MISSING",
          "error",
          folded.has(resolved.toLowerCase())
            ? "Filename case differs from packaged bytes"
            : "Referenced runtime file is missing",
          { ...evidence, resolved, actual: folded.get(resolved.toLowerCase()) },
        ),
      );
  }
  function javascript(source, owner) {
    let ast;
    try {
      ast = parse(source, { ecmaVersion: "latest", sourceType: "module" });
    } catch (error) {
      findings.push(
        issue(
          "ASSET_JS_PARSE",
          "error",
          "Could not inspect script asset literals",
          { owner, error: error.message },
        ),
      );
      return;
    }
    function walk(n, parent = null, key = null) {
      if (!n || typeof n !== "object") return;
      if (
        n.type === "Literal" &&
        typeof n.value === "string" &&
        !(parent?.type === "Property" && key === "key" && !parent.computed) &&
        !(
          parent?.type === "NewExpression" &&
          parent.callee?.name === "URL" &&
          parent.arguments[0] === n
        ) &&
        extension.test(n.value) &&
        /^(?:\.?\.?\/|assets\/|vendor\/|https?:|\/)/i.test(n.value)
      )
        inspect(n.value, owner, "", "script-literal-document-base");
      if (
        n.type === "TemplateLiteral" &&
        n.expressions.length &&
        n.quasis.some((q) => /assets\//.test(q.value.raw))
      )
        unresolved.push({
          owner,
          kind: "dynamic-template",
          source: source.slice(n.start, n.end).slice(0, 180),
        });
      if (
        n.type === "NewExpression" &&
        n.callee?.name === "URL" &&
        n.arguments[0]?.type === "Literal" &&
        typeof n.arguments[0].value === "string"
      ) {
        const base = n.arguments[1];
        if (
          base?.type === "MemberExpression" &&
          base.object?.type === "MetaProperty" &&
          base.property?.name === "url"
        )
          inspect(
            n.arguments[0].value,
            owner,
            path.posix.dirname(owner),
            "module-url",
          );
        else
          unresolved.push({
            owner,
            kind: "url-with-dynamic-base",
            source: source.slice(n.start, n.end).slice(0, 180),
          });
      }
      for (const [k, v] of Object.entries(n)) {
        if (["start", "end", "loc"].includes(k)) continue;
        if (Array.isArray(v)) v.forEach((child) => walk(child, n, k));
        else if (v?.type) walk(v, n, k);
      }
    }
    walk(ast);
  }
  function cssUrls(source, owner, kind) {
    const start = /url\(\s*/gi;
    let hit;
    while ((hit = start.exec(source))) {
      let at = start.lastIndex,
        value = "",
        quote = ['"', "'"].includes(source[at]) ? source[at++] : null;
      while (at < source.length) {
        const char = source[at++];
        if (char === "\\" && at < source.length) {
          value += source[at++];
          continue;
        }
        if (quote ? char === quote : char === ")") break;
        value += char;
      }
      if (quote) {
        while (at < source.length && /\s/.test(source[at])) at++;
        if (source[at] === ")") at++;
      }
      start.lastIndex = at;
      inspect(value.trim(), owner, path.posix.dirname(owner), kind);
    }
  }
  for (const f of files) {
    const ext = path.posix.extname(f.name),
      source = [".html", ".css", ".js", ".mjs"].includes(ext)
        ? f.data.toString("utf8")
        : "";
    if (ext === ".html") {
      for (const match of source.matchAll(
        /\b(?:src|href|poster)\s*=\s*["']([^"']*)["']/gi,
      ))
        inspect(match[1], f.name, path.posix.dirname(f.name), "html-attribute");
      if (/<base\b/i.test(source))
        findings.push(
          issue(
            "ASSET_BASE_TAG",
            "review",
            "Base element changes all relative resolution; browser nested-prefix test is mandatory",
            { owner: f.name },
          ),
        );
      for (const match of source.matchAll(
        /<script\b[^>]*>([\s\S]*?)<\/script>/gi,
      ))
        if (match[1].trim()) javascript(match[1], f.name);
      cssUrls(source, f.name, "inline-css");
    } else if (ext === ".css") cssUrls(source, f.name, "css");
    else if (ext === ".js" || ext === ".mjs") javascript(source, f.name);
  }
  return {
    passed: !findings.some((f) => f.severity === "error"),
    files: files.length,
    references,
    findings,
    unresolved,
    scope:
      "Static attributes, CSS url and asset-like JS literals. Dynamic paths require adapter enumeration and nested-prefix browser observations.",
  };
}
