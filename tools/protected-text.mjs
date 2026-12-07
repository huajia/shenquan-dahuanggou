import fs from "node:fs";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { visitExecutableScripts } from "./dynamic-execution-check.mjs";
import { findProjectWords } from "./project-word-check.mjs";
import { findPseudoProtocols } from "./pseudo-protocol-check.mjs";
const require = createRequire(import.meta.url);
export const parseProtectedSource = (source) => {
  const parser = require("acorn"),
    options = {
      ecmaVersion: "latest",
      locations: true,
      allowHashBang: true,
      allowReturnOutsideFunction: true,
    };
  try {
    return parser.parse(source, { ...options, sourceType: "script" });
  } catch {
    return parser.parse(source, { ...options, sourceType: "module" });
  }
};
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
export function walkProtectedSource(root, visit) {
  const queue = [{ node: root, parent: null, field: null }];
  while (queue.length) {
    const item = queue.pop();
    visit(item);
    for (const [field, value] of Object.entries(item.node)) {
      if (field === "loc") continue;
      if (Array.isArray(value)) {
        for (let i = value.length - 1; i >= 0; i--)
          if (value[i]?.type)
            queue.push({ node: value[i], parent: item.node, field });
      } else if (value?.type)
        queue.push({ node: value, parent: item.node, field });
    }
  }
}
export function sealTextTable(table) {
  const plain = Buffer.from(JSON.stringify(table)),
    key = crypto.randomBytes(32),
    nonce = crypto.randomBytes(12);
  if (plain.length > 16 * 1024 * 1024 || table.length > 100000)
    throw Error("Text table exceeds packet limit");
  const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from("ITXT1"));
  const body = Buffer.concat([
    cipher.update(plain),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return {
    packet: [
      "ITXT1",
      key.toString("hex"),
      nonce.toString("hex"),
      body.toString("hex"),
    ].join(":"),
    plainBytes: plain.length,
    plainSha256: sha(plain),
  };
}
export function readTextPacket(packet) {
  const parts = packet.split(":");
  if (
    parts.length !== 4 ||
    parts[0] !== "ITXT1" ||
    !/^[0-9a-f]{64}$/.test(parts[1]) ||
    !/^[0-9a-f]{24}$/.test(parts[2]) ||
    parts[3].length < 32 ||
    parts[3].length > 32 * 1024 * 1024 ||
    parts[3].length % 2 ||
    /[^0-9a-f]/.test(parts[3])
  )
    throw Error("Invalid protected text packet");
  const body = Buffer.from(parts[3], "hex"),
    cipher = crypto.createDecipheriv(
      "aes-256-gcm",
      Buffer.from(parts[1], "hex"),
      Buffer.from(parts[2], "hex"),
    );
  cipher.setAAD(Buffer.from("ITXT1"));
  cipher.setAuthTag(body.subarray(-16));
  const plain = Buffer.concat([
    cipher.update(body.subarray(0, -16)),
    cipher.final(),
  ]);
  const table = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(plain),
  );
  if (
    !Array.isArray(table) ||
    table.length > 100000 ||
    table.some((value) => typeof value !== "string")
  )
    throw Error("Invalid protected text table");
  return { table, plainBytes: plain.length, plainSha256: sha(plain) };
}
export function reviewProtectedStrings(
  table,
  { file = "app.js", enforceWords = true } = {},
) {
  const issues = [],
    currency = [];
  for (const [textIndex, text] of table.entries()) {
    for (const hit of enforceWords ? findProjectWords(text, { file }) : [])
      issues.push({ code: "FORBIDDEN_WORD", file, textIndex, ...hit });
    for (const hit of findPseudoProtocols(text))
      issues.push({
        code: "FORBIDDEN_PSEUDO_PROTOCOL",
        file,
        textIndex,
        ...hit,
      });
    if (/[$＄￥¥€£¢¤₽₩₹₿]/u.test(text)) currency.push({ textIndex, text });
  }
  return { issues, currency };
}
export async function protectRuntimeText(
  source,
  { esbuild, root, targets, option, enforceWords = true } = {},
) {
  if (
    option !== undefined &&
    option !== false &&
    option !== true &&
    (typeof option !== "object" || option === null || Array.isArray(option))
  )
    throw Error("Invalid textProtection configuration");
  if (option === false || option?.enabled === false)
    return { code: source, report: { enabled: false, entries: 0 } };
  const include = option?.include ?? [];
  if (
    !Array.isArray(include) ||
    include.some((value) => typeof value !== "string")
  )
    throw Error("textProtection.include must be an array of exact strings");
  const explicit = new Set(include),
    table = [],
    index = new Map(),
    edits = [],
    skipped = [];
  let binding = "__textTable_" + sha(source).slice(0, 12);
  while (source.includes(binding)) binding += "_";
  walkProtectedSource(
    parseProtectedSource(source),
    ({ node, parent, field }) => {
      if (
        node.type !== "Literal" ||
        typeof node.value !== "string" ||
        !(/\p{Script=Han}/u.test(node.value) || explicit.has(node.value))
      )
        return;
      if (
        (field === "key" && !parent.computed) ||
        (field === "property" && !parent.computed) ||
        parent?.directive
      ) {
        skipped.push({
          line: node.loc.start.line,
          kind: parent.type,
          sha256: sha(node.value),
        });
        return;
      }
      let at = index.get(node.value);
      if (at === undefined) {
        at = table.length;
        index.set(node.value, at);
        table.push(node.value);
      }
      edits.push({
        start: node.start,
        end: node.end,
        text: binding + "[" + at + "]",
      });
    },
  );
  if (!table.length)
    return { code: source, report: { enabled: true, entries: 0, skipped } };
  const review = reviewProtectedStrings(table, { enforceWords });
  if (review.issues.length)
    throw Error(
      "Protected text original review failed: " + JSON.stringify(review.issues),
    );
  let transformed = source;
  for (const edit of edits.sort((a, b) => b.start - a.start))
    transformed =
      transformed.slice(0, edit.start) +
      edit.text +
      transformed.slice(edit.end);
  const sealed = sealTextTable(table);
  const helper = pathToFileURL(
    fileURLToPath(new URL("../src/text-table.mjs", import.meta.url)),
  ).href;
  const aes = pathToFileURL(require.resolve("@noble/ciphers/aes.js")).href;
  const open = binding + "_open",
    decrypt = binding + "_aes";
  const bundled = await esbuild.build({
    absWorkingDir: root,
    stdin: {
      contents: `import {openTextTable as ${open}} from ${JSON.stringify(helper)};\nimport {gcm as ${decrypt}} from ${JSON.stringify(aes)};\nconst ${binding}=${open}(${JSON.stringify(sealed.packet)},(key,nonce,data,aad)=>${decrypt}(key,nonce,aad).decrypt(data));\n${transformed}`,
      resolveDir: root,
      loader: "js",
    },
    bundle: true,
    write: false,
    format: "iife",
    target: targets,
    supported: { "template-literal": false },
    legalComments: "inline",
    plugins: [
      {
        name: "protected-text-file-imports",
        setup(build) {
          build.onResolve({ filter: /^file:/ }, (args) => ({
            path: fileURLToPath(args.path),
          }));
        },
      },
    ],
  });
  const license = fs.readFileSync(
    new URL("../node_modules/@noble/ciphers/LICENSE", import.meta.url),
    "utf8",
  );
  return {
    code:
      "/*! @license @noble/ciphers 2.4.0\n" +
      license +
      "\n*/\n" +
      bundled.outputFiles[0].text,
    report: {
      enabled: true,
      algorithm: "AES-256-GCM",
      format: "ITXT1",
      entries: table.length,
      occurrences: edits.length,
      plainBytes: sealed.plainBytes,
      plainSha256: sealed.plainSha256,
      packetBytes: Buffer.byteLength(sealed.packet),
      originalReview: { passed: true, currency: review.currency },
      skipped,
      synchronous: true,
      additionalRequests: 0,
      keyIsPublic: true,
      reproducible: false,
      scope:
        "Han string values and exact include values in bundled entry; static keys, directives, regex, license notices and separate files retain their bytes",
    },
  };
}
export function inspectProtectedText(
  source,
  { file = "app.js", enforceWords = true } = {},
) {
  const packets = [],
    issues = [];
  visitExecutableScripts(source, { file }, (text) => {
    let tree;
    try {
      tree = parseProtectedSource(text);
    } catch {
      return;
    }
    walkProtectedSource(tree, ({ node }) => {
      if (
        node.type !== "Literal" ||
        typeof node.value !== "string" ||
        !node.value.startsWith("ITXT1:")
      )
        return;
      try {
        const decoded = readTextPacket(node.value),
          review = reviewProtectedStrings(decoded.table, {
            file,
            enforceWords,
          });
        packets.push({
          file,
          line: node.loc.start.line,
          entries: decoded.table.length,
          plainBytes: decoded.plainBytes,
          plainSha256: decoded.plainSha256,
          currency: review.currency,
          authenticated: true,
        });
        issues.push(...review.issues);
      } catch {
        issues.push({
          code: "PROTECTED_TEXT_INVALID",
          file,
          line: node.loc.start.line,
          detail: "Protected text packet is malformed or failed authentication",
        });
      }
    });
  });
  return { packets, issues };
}
