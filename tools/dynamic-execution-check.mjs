import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
let parser;
function parse(text, sourceType) {
  parser ??= require("acorn");
  return parser.parse(text, {
    ecmaVersion: "latest",
    sourceType,
    allowHashBang: true,
    allowReturnOutsideFunction: true,
  });
}
const union = (...sets) => new Set(sets.flatMap((s) => [...s]));
const functions = new Set([
  "FunctionExpression",
  "ArrowFunctionExpression",
  "FunctionDeclaration",
]);
const globals = new Map([
  ["Worker", "worker-constructor"],
  ["SharedWorker", "worker-constructor"],
  ["navigator", "navigator"],
  ["eval", "eval"],
  ["Function", "function-generator"],
  ["setTimeout", "timer"],
  ["setInterval", "timer"],
  ["execScript", "eval"],
  ...["window", "self", "globalThis", "global", "top", "parent"].map((x) => [
    x,
    "global",
  ]),
  ...[
    "Object",
    "Array",
    "String",
    "Number",
    "Boolean",
    "RegExp",
    "Promise",
  ].map((x) => [x, "callable"]),
  ["Reflect", "reflect"],
]);
function children(node) {
  const out = [];
  for (const [key, value] of Object.entries(node)) {
    if (["start", "end", "loc"].includes(key)) continue;
    if (Array.isArray(value)) {
      for (const n of value) if (n?.type) out.push(n);
    } else if (value?.type) out.push(value);
  }
  return out;
}
// Static analysis only: never invokes, imports or evaluates submitted code.
export function findDynamicExecution(
  source,
  { file = "runtime.js", workers = false } = {},
) {
  const findings = [],
    lines = [0];
  for (let i = 0; i < source.length; i++)
    if (source[i] === "\n") lines.push(i + 1);
  function report(code, index, kind, detail) {
    let low = 0,
      high = lines.length;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if (lines[mid] <= index) low = mid;
      else high = mid;
    }
    findings.push({
      code,
      index,
      line: low + 1,
      column: index - lines[low] + 1,
      kind,
      detail,
      snippet: source
        .slice(Math.max(0, index - 40), Math.min(source.length, index + 180))
        .replace(/[\r\n\t]/g, " "),
    });
  }
  function inspect(text, offset = 0, map = null, sourceType = null) {
    const original = (i) => offset + (map?.[Math.min(i, map.length - 1)] ?? i);
    let ast;
    try {
      if (sourceType) ast = parse(text, sourceType);
      else {
        try {
          ast = parse(text, "script");
        } catch {
          ast = parse(text, "module");
        }
      }
    } catch (error) {
      report(
        "DYNAMIC_EXECUTION_PARSE_ERROR",
        original(error.pos ?? 0),
        "unparsed-script",
        "Cannot complete dynamic execution inspection: " + error.message,
      );
      return;
    }
    const root = { parent: null, function: true, bindings: new Map() },
      scopes = new WeakMap(),
      nodes = [],
      assignments = [];
    const declare = (scope, name, value) => {
      let b = scope.bindings.get(name);
      if (!b) scope.bindings.set(name, (b = { values: [] }));
      if (value) b.values.push(value);
      return b;
    };
    function names(pattern, scope, value = null) {
      if (!pattern) return;
      if (pattern.type === "Identifier") declare(scope, pattern.name, value);
      else if (pattern.type === "AssignmentPattern")
        names(pattern.left, scope, pattern.right);
      else if (pattern.type === "RestElement") names(pattern.argument, scope);
      else if (pattern.type === "ObjectPattern") {
        for (const p of pattern.properties) {
          if (p.type === "RestElement") names(p.argument, scope);
          else
            names(
              p.value,
              scope,
              value
                ? {
                    type: "MemberExpression",
                    object: value,
                    property: p.key,
                    computed: p.computed,
                  }
                : null,
            );
        }
      } else if (pattern.type === "ArrayPattern")
        for (const p of pattern.elements) names(p, scope);
    }
    const stack = [{ node: ast, scope: root }];
    while (stack.length) {
      let { node, scope } = stack.pop();
      if (node.type === "FunctionDeclaration" && node.id)
        declare(scope, node.id.name, node);
      if (functions.has(node.type)) {
        scope = { parent: scope, function: true, bindings: new Map() };
        if (node.id) declare(scope, node.id.name, node);
        for (const p of node.params) names(p, scope);
      } else if (
        [
          "BlockStatement",
          "CatchClause",
          "ForStatement",
          "ForOfStatement",
          "ForInStatement",
        ].includes(node.type)
      )
        scope = { parent: scope, function: false, bindings: new Map() };
      scopes.set(node, scope);
      nodes.push(node);
      if (node.type === "VariableDeclaration") {
        let target = scope;
        if (node.kind === "var")
          while (!target.function) target = target.parent;
        for (const d of node.declarations) names(d.id, target, d.init);
      }
      if (node.type === "ClassDeclaration" && node.id)
        declare(scope, node.id.name, { type: "NativeCallable" });
      if (node.type === "ImportDeclaration")
        for (const s of node.specifiers) declare(scope, s.local.name, null);
      if (node.type === "CatchClause") names(node.param, scope);
      if (
        node.type === "AssignmentExpression" &&
        node.operator === "=" &&
        node.left.type === "Identifier"
      )
        assignments.push({ scope, name: node.left.name, value: node.right });
      for (const child of children(node)) stack.push({ node: child, scope });
    }
    const binding = (scope, name) => {
      for (let s = scope; s; s = s.parent)
        if (s.bindings.has(name)) return s.bindings.get(name);
      return null;
    };
    for (const a of assignments) {
      const b = binding(a.scope, a.name);
      if (b) b.values.push(a.value);
    }
    function constant(n, scope, seen = new Set(), depth = 0) {
      if (!n || depth > 12) return null;
      scope = scopes.get(n) ?? scope;
      if (n.type === "Literal" && typeof n.value === "string") return n.value;
      if (n.type === "TemplateLiteral" && !n.expressions.length)
        return n.quasis[0].value.cooked;
      if (n.type === "BinaryExpression" && n.operator === "+") {
        const a = constant(n.left, scope, seen, depth + 1),
          b = constant(n.right, scope, seen, depth + 1);
        return a !== null && b !== null && a.length + b.length <= 1024
          ? a + b
          : null;
      }
      if (n.type === "Identifier") {
        const b = binding(scope, n.name);
        if (!b || seen.has(b) || b.values.length !== 1) return null;
        seen = new Set(seen).add(b);
        return constant(b.values[0], scope, seen, depth + 1);
      }
      return null;
    }
    const property = (n, s) =>
      n.computed ? constant(n.property, s) : n.property?.name;
    function resolve(n, scope, seen = new Set(), depth = 0) {
      if (!n || depth > 20) return new Set();
      scope = scopes.get(n) ?? scope;
      if (n.type === "Identifier") {
        const b = binding(scope, n.name);
        if (!b)
          return new Set(globals.has(n.name) ? [globals.get(n.name)] : []);
        if (seen.has(b)) return new Set();
        seen = new Set(seen).add(b);
        return union(
          ...b.values.map((v) => resolve(v, scope, seen, depth + 1)),
        );
      }
      if (
        functions.has(n.type) ||
        n.type === "NativeCallable" ||
        n.type === "ClassExpression"
      )
        return new Set(["callable"]);
      if (n.type === "ThisExpression" && !scope.parent)
        return new Set(["global"]);
      if (n.type === "ChainExpression")
        return resolve(n.expression, scope, seen, depth + 1);
      if (n.type === "SequenceExpression")
        return resolve(n.expressions.at(-1), scope, seen, depth + 1);
      if (n.type === "ConditionalExpression" || n.type === "LogicalExpression")
        return union(
          resolve(n.consequent ?? n.left, scope, seen, depth + 1),
          resolve(n.alternate ?? n.right, scope, seen, depth + 1),
        );
      if (n.type === "AssignmentExpression")
        return resolve(n.right, scope, seen, depth + 1);
      if (n.type === "MemberExpression") {
        const key = property(n, scope),
          base = resolve(n.object, scope, seen, depth + 1),
          out = new Set();
        if (base.has("global")) {
          if (globals.has(key)) out.add(globals.get(key));
        }
        if (base.has("navigator") && key === "serviceWorker")
          out.add("service-worker-container");
        if (base.has("service-worker-container") && key === "register")
          out.add("worker-registration");
        if (key === "constructor") {
          if (
            [...base].some((v) =>
              [
                "callable",
                "function-generator",
                "eval",
                "timer",
                "function-prototype",
              ].includes(v),
            )
          )
            out.add("function-generator");
          if (
            ["ArrayExpression", "ObjectExpression", "Literal"].includes(
              n.object.type,
            )
          )
            out.add("callable");
        } else if (["call", "apply", "bind"].includes(key)) {
          for (const b of base) out.add(b);
        } else if (key === "prototype" && base.has("function-generator"))
          out.add("function-prototype");
        else if (
          ["filter", "map", "forEach", "sort", "slice", "toString"].includes(
            key,
          )
        )
          out.add("callable");
        return out;
      }
      if (n.type === "CallExpression") {
        const callee =
          n.callee.type === "ChainExpression" ? n.callee.expression : n.callee;
        if (callee.type === "MemberExpression") {
          const key = property(callee, scope),
            base = resolve(callee.object, scope, seen, depth + 1);
          if (key === "bind") return base;
          if (
            key === "getPrototypeOf" &&
            base.has("callable") &&
            functions.has(n.arguments[0]?.type)
          )
            return new Set(["function-prototype"]);
          if (key === "get" && base.has("reflect"))
            return resolve(
              {
                type: "MemberExpression",
                object: n.arguments[0],
                property: n.arguments[1],
                computed: true,
              },
              scope,
              seen,
              depth + 1,
            );
        }
      }
      return new Set();
    }
    for (const n of nodes) {
      if (
        ![
          "CallExpression",
          "NewExpression",
          "TaggedTemplateExpression",
        ].includes(n.type)
      )
        continue;
      const callee = n.callee ?? n.tag,
        scope = scopes.get(n),
        key =
          callee.type === "MemberExpression" ? property(callee, scope) : null;
      if (key === "bind") continue; // Acquiring a bound callable is checked when it is invoked.
      let targets = resolve(callee, scope),
        args = n.arguments ?? [],
        kind;
      if (
        callee.type === "MemberExpression" &&
        resolve(callee.object, scope).has("reflect") &&
        ["construct", "apply"].includes(key)
      ) {
        targets = resolve(args[0], scope);
        args =
          args[1]?.type === "ArrayExpression"
            ? args[1].elements
            : args[2]?.type === "ArrayExpression"
              ? args[2].elements
              : [];
      }
      if (
        workers &&
        (targets.has("worker-constructor") ||
          targets.has("worker-registration"))
      )
        report(
          "PLATFORM_UNSUPPORTED_WORKER",
          original(n.start),
          "Worker",
          "目标平台不支持 Worker；请使用页面内协作执行模块，不能把原生 Worker 创建或注册代码带入运行包",
        );
      if (targets.has("eval")) kind = "eval";
      else if (targets.has("function-generator")) kind = "Function";
      else if (targets.has("timer")) {
        const first =
          key === "call"
            ? args[1]
            : key === "apply" && args[1]?.type === "ArrayExpression"
              ? args[1].elements[0]
              : args[0];
        if (
          constant(first, scope) !== null ||
          first?.type === "TemplateLiteral" ||
          (first?.type === "BinaryExpression" && first.operator === "+")
        )
          kind = "string-timer";
      }
      if (kind)
        report(
          "FORBIDDEN_DYNAMIC_EXECUTION",
          original(n.start),
          kind,
          "Dynamic JavaScript execution via " + kind + " is not uploadable",
        );
    }
  }
  const ext = path.extname(file).toLowerCase();
  if ([".js", ".mjs", ".cjs"].includes(ext)) inspect(source);
  else if ([".html", ".svg", ".xml"].includes(ext)) {
    const tags =
      /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<([A-Za-z][\w:.-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g;
    let match;
    while ((match = tags.exec(source))) {
      if (!match[1]) continue;
      const fullTag = match[1].toLowerCase(),
        tag = fullTag.split(":").at(-1),
        attrs = [];
      const attr = /([^\s=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
      attr.lastIndex = match[0].indexOf(match[1]) + match[1].length;
      let a;
      while ((a = attr.exec(match[0]))) {
        const raw = a[2] ?? a[3] ?? a[4] ?? "",
          local = raw ? a.index + a[0].lastIndexOf(raw) : a.index;
        attrs.push({
          name: a[1].toLowerCase(),
          value: raw,
          index: match.index + local,
        });
      }
      for (const a of attrs)
        if (/^on[a-z]/.test(a.name) && a.value) {
          const decoded = decodeAttribute(a.value);
          inspect(decoded.text, a.index, decoded.map, "script");
        }
      if (tag === "script") {
        const close = new RegExp("</" + fullTag + "\\s*>", "gi");
        close.lastIndex = tags.lastIndex;
        const end = close.exec(source),
          bodyEnd = end?.index ?? source.length,
          start = tags.lastIndex;
        const type =
          attrs
            .find((a) => a.name === "type")
            ?.value.trim()
            .toLowerCase() ?? "";
        if (
          !type ||
          type === "module" ||
          /^(?:(?:text|application)\/(?:x-)?(?:java|ecma)script(?:1\.[0-5])?|text\/(?:jscript|livescript))(?:\s*;|$)/.test(
            type,
          )
        ) {
          let body = source.slice(start, bodyEnd);
          if (ext !== ".html")
            body = body.replace(/<!\[CDATA\[|\]\]>/g, (m) =>
              " ".repeat(m.length),
            );
          if (body.trim())
            inspect(body, start, null, type === "module" ? "module" : "script");
        }
        tags.lastIndex = end ? close.lastIndex : source.length;
      } else if (["style", "textarea", "title"].includes(tag)) {
        const close = new RegExp("</" + tag + "\\s*>", "gi");
        close.lastIndex = tags.lastIndex;
        const end = close.exec(source);
        tags.lastIndex = end ? close.lastIndex : source.length;
      }
    }
  }
  const seen = new Set();
  return findings
    .sort((a, b) => a.index - b.index)
    .filter((hit) => {
      const key = hit.index + ":" + hit.kind;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}
export function findUnsupportedWorkers(source, options = {}) {
  return findDynamicExecution(source, { ...options, workers: true }).filter(
    (hit) => hit.code === "PLATFORM_UNSUPPORTED_WORKER",
  );
}
function decodeAttribute(source) {
  let text = "",
    map = [],
    last = 0;
  const entities =
    /&#x([\da-f]+);?|&#(\d+);?|&(quot|apos|amp|lt|gt|Tab|NewLine);/gi;
  for (const m of source.matchAll(entities)) {
    text += source.slice(last, m.index);
    for (let i = last; i < m.index; i++) map.push(i);
    const n = m[1] ? parseInt(m[1], 16) : m[2] ? Number(m[2]) : null,
      value =
        n !== null
          ? n > 0 && n <= 0x10ffff
            ? String.fromCodePoint(n)
            : "\uFFFD"
          : {
              quot: '"',
              apos: "'",
              amp: "&",
              lt: "<",
              gt: ">",
              tab: "\t",
              newline: "\n",
            }[m[3].toLowerCase()];
    text += value;
    for (let i = 0; i < value.length; i++) map.push(m.index);
    last = m.index + m[0].length;
  }
  text += source.slice(last);
  for (let i = last; i < source.length; i++) map.push(i);
  return { text, map };
}

export function visitExecutableScripts(
  source,
  { file = "runtime.js" } = {},
  inspect,
) {
  const ext = path.extname(file).toLowerCase();
  if ([".js", ".mjs", ".cjs"].includes(ext)) inspect(source);
  else if ([".html", ".svg", ".xml"].includes(ext)) {
    const tags =
      /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<([A-Za-z][\w:.-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g;
    let match;
    while ((match = tags.exec(source))) {
      if (!match[1]) continue;
      const fullTag = match[1].toLowerCase(),
        tag = fullTag.split(":").at(-1),
        attrs = [];
      const attr = /([^\s=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
      attr.lastIndex = match[0].indexOf(match[1]) + match[1].length;
      let a;
      while ((a = attr.exec(match[0]))) {
        const raw = a[2] ?? a[3] ?? a[4] ?? "",
          local = raw ? a.index + a[0].lastIndexOf(raw) : a.index;
        attrs.push({
          name: a[1].toLowerCase(),
          value: raw,
          index: match.index + local,
        });
      }
      for (const a of attrs)
        if (/^on[a-z]/.test(a.name) && a.value) {
          const decoded = decodeAttribute(a.value);
          inspect(decoded.text, a.index, decoded.map, "script");
        }
      if (tag === "script") {
        const close = new RegExp("</" + fullTag + "\\s*>", "gi");
        close.lastIndex = tags.lastIndex;
        const end = close.exec(source),
          bodyEnd = end?.index ?? source.length,
          start = tags.lastIndex;
        const type =
          attrs
            .find((a) => a.name === "type")
            ?.value.trim()
            .toLowerCase() ?? "";
        if (
          !type ||
          type === "module" ||
          /^(?:(?:text|application)\/(?:x-)?(?:java|ecma)script(?:1\.[0-5])?|text\/(?:jscript|livescript))(?:\s*;|$)/.test(
            type,
          )
        ) {
          let body = source.slice(start, bodyEnd);
          if (ext !== ".html")
            body = body.replace(/<!\[CDATA\[|\]\]>/g, (m) =>
              " ".repeat(m.length),
            );
          if (body.trim())
            inspect(body, start, null, type === "module" ? "module" : "script");
        }
        tags.lastIndex = end ? close.lastIndex : source.length;
      } else if (["style", "textarea", "title"].includes(tag)) {
        const close = new RegExp("</" + tag + "\\s*>", "gi");
        close.lastIndex = tags.lastIndex;
        const end = close.exec(source);
        tags.lastIndex = end ? close.lastIndex : source.length;
      }
    }
  }
}
