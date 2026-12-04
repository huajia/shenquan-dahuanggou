import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { qaDependency } from "./dependencies.mjs";
import { issue } from "./rules.mjs";
import { reviewCopy } from "./copy-review.mjs";
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex"),
  han = (s) => /[\u3400-\u9fff]/u.test(s);
const tokens = (s) =>
  [
    ...s.matchAll(
      /\{\{expr:\d+\}\}|<\/?[A-Za-z][^>]*>|%(?:\d+\$)?[sdif]|\{[A-Za-z_]\w*\}/g,
    ),
  ]
    .map((m) => m[0])
    .sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function inside(root, name) {
  const p = path.resolve(root, name);
  if (p !== root && !p.startsWith(root + path.sep))
    throw Error("Text source outside project: " + name);
  if (
    fs.existsSync(p) &&
    !fs.realpathSync(p).startsWith(fs.realpathSync(root) + path.sep)
  )
    throw Error("Linked text source outside project: " + name);
  return p;
}
export function exportText(root, { sources = ["src", "index.html"] } = {}) {
  root = path.resolve(root);
  const files = [];
  function walk(p) {
    if (!fs.existsSync(p)) return;
    if (fs.statSync(p).isDirectory()) {
      for (const e of fs.readdirSync(p, { withFileTypes: true })) {
        if (e.isSymbolicLink())
          throw Error("Linked text sources are not allowed");
        if (
          !/^(?:node_modules|vendor|work|tests?|v|dist|preview.*)$/.test(e.name)
        )
          walk(path.join(p, e.name));
      }
    } else if (/\.(?:m?js|html|json)$/.test(p)) files.push(p);
  }
  for (const name of sources) walk(inside(root, name));
  const entries = [],
    records = [],
    parseErrors = [],
    parse = qaDependency("acorn").parse;
  for (const file of [...new Set(files)].sort()) {
    const name = path.relative(root, file).replaceAll("\\", "/"),
      source = fs.readFileSync(file, "utf8"),
      occurrences = new Map();
    records.push({ file: name, sha256: sha(source) });
    function add({ start, end, text, context, kind, expressions = [] }) {
      if (!han(text)) return;
      const ordinal = occurrences.get(context) ?? 0;
      occurrences.set(context, ordinal + 1);
      entries.push({
        id: "TXT-" + sha(name + "\0" + context + "\0" + ordinal).slice(0, 16),
        file: name,
        line: source.slice(0, start).split("\n").length,
        start,
        end,
        context,
        kind,
        text,
        revision: "",
        expressions,
        protected: tokens(text),
        maxChars: /rule|shortRules/.test(context)
          ? 8
          : /button|label|title|name/i.test(context)
            ? 40
            : null,
        category: /throw|Error|console|assert/.test(context)
          ? "internal-review"
          : "player-candidate",
        sourceHash: sha(source.slice(start, end)),
      });
    }
    if (name.endsWith(".html")) {
      const masked = source.replace(
        /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,
        (m) => " ".repeat(m.length),
      );
      for (const m of masked.matchAll(/>([^<>]+)</g)) {
        const raw = m[1],
          lead = raw.length - raw.trimStart().length,
          text = raw.trim();
        if (text)
          add({
            start: m.index + 1 + lead,
            end: m.index + 1 + lead + text.length,
            text,
            context: "html:text",
            kind: "html-text",
          });
      }
      for (const m of masked.matchAll(
        /\b(?:alt|title|aria-label|placeholder)\s*=\s*(["'])(.*?)\1/gi,
      )) {
        const offset = m[0].indexOf(m[1]) + 1;
        add({
          start: m.index + offset,
          end: m.index + offset + m[2].length,
          text: m[2],
          context: "html:attribute",
          kind: "html-attribute",
        });
      }
      continue;
    }
    let ast;
    try {
      ast = parse(name.endsWith(".json") ? "(" + source + ")" : source, {
        ecmaVersion: "latest",
        sourceType: "module",
        allowHashBang: true,
      });
    } catch (error) {
      parseErrors.push({ file: name, error: error.message });
      continue;
    }
    const shift = name.endsWith(".json") ? 1 : 0;
    function visit(n, trail = []) {
      if (!n || !n.type) return;
      const key =
          n.type === "Property"
            ? (n.key.name ?? n.key.value)
            : n.type === "VariableDeclarator"
              ? n.id.name
              : n.type === "FunctionDeclaration"
                ? n.id?.name
                : n.type === "CallExpression" || n.type === "NewExpression"
                  ? (n.callee.name ?? n.callee.property?.name)
                  : n.type === "ThrowStatement"
                    ? "throw"
                    : null,
        next = key ? [...trail, key].slice(-6) : trail,
        context = next.join(".") || "literal";
      if (n.type === "Literal" && typeof n.value === "string")
        add({
          start: n.start - shift,
          end: n.end - shift,
          text: n.value,
          context,
          kind: name.endsWith(".json") ? "json-string" : "js-string",
        });
      if (n.type === "TemplateLiteral") {
        const expressions = n.expressions.map((e) =>
            source.slice(e.start - shift, e.end - shift),
          ),
          text = n.quasis
            .map(
              (q, i) =>
                (q.value.cooked ?? q.value.raw) +
                (i < expressions.length ? "{{expr:" + (i + 1) + "}}" : ""),
            )
            .join("");
        add({
          start: n.start - shift,
          end: n.end - shift,
          text,
          context,
          kind: "js-template",
          expressions,
        });
        for (const e of n.expressions) visit(e, next);
        return;
      }
      for (const [k, v] of Object.entries(n)) {
        if (
          ["start", "end", "loc"].includes(k) ||
          (n.type === "Property" && k === "key" && !n.computed)
        )
          continue;
        if (Array.isArray(v)) v.forEach((x) => visit(x, next));
        else if (v?.type) visit(v, next);
      }
    }
    visit(ast);
  }
  const groups = new Map();
  for (const e of entries) {
    const list = groups.get(e.text) ?? [];
    list.push(e.id);
    groups.set(e.text, list);
  }
  return {
    schema: 1,
    createdAt: new Date().toISOString(),
    scope:
      "Static source candidates, including inactive branches. Comments, runtime-generated names, and text baked into images are not claimed as covered.",
    sources: records,
    parseErrors,
    entries,
    copyReview: reviewCopy(entries),
    duplicates: [...groups]
      .filter(([, ids]) => ids.length > 1)
      .map(([text, ids]) => ({ text, ids })),
  };
}
export function writeTextCatalog(catalog, out) {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(
    path.join(out, "catalog.json"),
    JSON.stringify(catalog, null, 2) + "\n",
  );
  fs.writeFileSync(
    path.join(out, "copy-review.json"),
    JSON.stringify(catalog.copyReview, null, 2) + "\n",
  );
  const cell = (s) => '"' + String(s ?? "").replaceAll('"', '""') + '"';
  const headers = [
    "id",
    "file",
    "line",
    "context",
    "category",
    "text",
    "revision",
    "protected",
  ];
  fs.writeFileSync(
    path.join(out, "catalog.tsv"),
    "\uFEFF" +
      headers.join("\t") +
      "\r\n" +
      catalog.entries
        .map((e) =>
          headers
            .map((k) =>
              cell(k === "protected" ? e.protected.join(" | ") : e[k]),
            )
            .join("\t"),
        )
        .join("\r\n"),
  );
  fs.writeFileSync(
    path.join(out, "readme.md"),
    "# 文本润色\n\n在 catalog.json 的 revision 或 catalog.tsv 的 revision 列改稿，保留 id、原文、占位符与标签。先运行 text-plan 验证并生成包外修改计划；不会直接覆盖源码。源码变动后重新导出，不能拿旧坐标盲改。\n\n" +
      catalog.scope +
      "\n",
  );
}
export function parseTsv(source) {
  const rows = [];
  let row = [],
    cell = "",
    quoted = false;
  source = source.replace(/^\uFEFF/, "");
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '"') {
      if (quoted && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (c === "\t" || c === "\n" || c === "\r")) {
      row.push(cell);
      cell = "";
      if (c !== "\t") {
        if (c === "\r" && source[i + 1] === "\n") i++;
        rows.push(row);
        row = [];
      }
    } else cell += c;
  }
  if (quoted) throw Error("Unterminated TSV quote");
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const headers = rows.shift();
  return rows
    .filter((r) => r.some(Boolean))
    .map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ""])));
}
export function planTextEdits(root, catalog, edited) {
  root = path.resolve(root);
  const findings = [],
    edits = [],
    known = new Map(catalog.entries.map((e) => [e.id, e])),
    seen = new Set(),
    files = new Map();
  for (const source of catalog.sources) {
    const p = inside(root, source.file);
    if (!fs.existsSync(p) || sha(fs.readFileSync(p)) !== source.sha256)
      findings.push(
        issue(
          "TEXT_STALE_SOURCE",
          "error",
          "Source differs from the exported revision",
          { file: source.file },
        ),
      );
  }
  for (const row of edited) {
    if (seen.has(row.id)) {
      findings.push(
        issue("TEXT_DUPLICATE_ID", "error", "Duplicate edited id", {
          id: row.id,
        }),
      );
      continue;
    }
    seen.add(row.id);
    const original = known.get(row.id);
    if (!original) {
      findings.push(
        issue("TEXT_UNKNOWN_ID", "error", "Unknown edited id", { id: row.id }),
      );
      continue;
    }
    if (row.text !== undefined && row.text !== original.text)
      findings.push(
        issue(
          "TEXT_ORIGINAL_CHANGED",
          "error",
          "Edit revision rather than the source text column",
          { id: row.id },
        ),
      );
    if (!row.revision) continue;
    const text = row.revision;
    if (!same(tokens(text), original.protected)) {
      findings.push(
        issue(
          "TEXT_PROTECTED_TOKEN",
          "error",
          "Placeholders, interpolation or markup changed",
          { id: row.id, expected: original.protected, actual: tokens(text) },
        ),
      );
      continue;
    }
    if (original.maxChars && [...text].length > original.maxChars)
      findings.push(
        issue(
          "TEXT_LENGTH",
          "review",
          "Text exceeds its inferred review budget",
          {
            id: row.id,
            characters: [...text].length,
            maxChars: original.maxChars,
          },
        ),
      );
    if (
      !same(
        original.text.match(/\d+(?:\.\d+)?/g) ?? [],
        text.match(/\d+(?:\.\d+)?/g) ?? [],
      )
    )
      findings.push(
        issue(
          "TEXT_RULE_NUMBER",
          "review",
          "Numbers changed; verify economy/time/rules",
          { id: row.id },
        ),
      );
    let replacement;
    if (original.kind === "js-template") {
      const escape = (s) =>
        s
          .replaceAll("\\", "\\\\")
          .replaceAll("`", "\\`")
          .replaceAll("${", "\\${");
      let value = "",
        from = 0;
      for (const m of text.matchAll(/\{\{expr:(\d+)\}\}/g)) {
        value +=
          escape(text.slice(from, m.index)) +
          "${" +
          original.expressions[+m[1] - 1] +
          "}";
        from = m.index + m[0].length;
      }
      replacement = "`" + value + escape(text.slice(from)) + "`";
    } else if (original.kind === "js-string" || original.kind === "json-string")
      replacement = JSON.stringify(text);
    else if (original.kind === "html-text")
      replacement = text
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
    else
      replacement = text
        .replaceAll("&", "&amp;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
    edits.push({
      id: row.id,
      file: original.file,
      start: original.start,
      end: original.end,
      sourceHash: original.sourceHash,
      replacement,
    });
  }
  for (const original of catalog.entries)
    if (!seen.has(original.id))
      findings.push(
        issue("TEXT_MISSING_ID", "error", "Edited catalog lost an entry", {
          id: original.id,
        }),
      );
  for (const edit of edits) {
    const list = files.get(edit.file) ?? [];
    list.push(edit);
    files.set(edit.file, list);
  }
  for (const [file, list] of files) {
    list.sort((a, b) => a.start - b.start);
    for (let i = 1; i < list.length; i++)
      if (list[i].start < list[i - 1].end)
        findings.push(
          issue(
            "TEXT_OVERLAPPING_EDIT",
            "error",
            "Nested template and expression edits overlap; split into separate reviewed changes",
            { file, ids: [list[i - 1].id, list[i].id] },
          ),
        );
  }
  return {
    passed: !findings.some((f) => f.severity === "error"),
    applied: false,
    findings,
    edits,
  };
}
