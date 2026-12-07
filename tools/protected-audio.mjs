import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { checkFileFormat } from "./file-format-check.mjs";
const require = createRequire(import.meta.url),
  parser = () => require("acorn");
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
const formats = new Set(["mp3", "m4a", "wav"]);
export function readAudioPacket(packet) {
  const parts = packet.split(":"),
    [version, format, key, nonce, encoded] = parts;
  if (
    parts.length !== 5 ||
    version !== "IAUD1" ||
    !formats.has(format) ||
    !/^[0-9a-f]{64}$/.test(key) ||
    !/^[0-9a-f]{24}$/.test(nonce) ||
    !encoded ||
    encoded.length > 28 * 1024 * 1024
  )
    throw Error("Invalid audio packet");
  const body = Buffer.from(encoded, "base64");
  if (body.length < 16 || body.toString("base64") !== encoded)
    throw Error("Invalid audio Base64");
  const cipher = crypto.createDecipheriv(
    "aes-256-gcm",
    Buffer.from(key, "hex"),
    Buffer.from(nonce, "hex"),
  );
  cipher.setAAD(Buffer.from("IAUD1:" + format));
  cipher.setAuthTag(body.subarray(-16));
  const plain = Buffer.concat([
    cipher.update(body.subarray(0, -16)),
    cipher.final(),
  ]);
  if (!checkFileFormat("." + format, plain).ok)
    throw Error("Invalid original audio container");
  return { plain, format, bytes: plain.length, sha256: sha(plain) };
}
export function sealAudio(bytes, format, { probe = true } = {}) {
  if (
    !formats.has(format) ||
    bytes.length > 20_000_000 ||
    !checkFileFormat("." + format, bytes).ok
  )
    throw Error("Expected valid MP3, M4A or WAV audio");
  if (probe) {
    const result = spawnSync(
      process.env.QA_FFPROBE ?? "ffprobe",
      [
        "-v",
        "error",
        "-count_frames",
        "-show_entries",
        "stream=codec_type,nb_read_frames",
        "-of",
        "json",
        "-i",
        "pipe:0",
      ],
      { input: bytes, timeout: 30000, maxBuffer: 200000, windowsHide: true },
    );
    if (
      result.error ||
      result.status !== 0 ||
      result.stderr.toString("utf8").trim()
    )
      throw Error("Audio decode verification failed");
    const streams = JSON.parse(result.stdout.toString("utf8")).streams;
    if (
      !streams?.length ||
      streams.some(
        (item) =>
          item.codec_type !== "audio" || !(Number(item.nb_read_frames) > 0),
      )
    )
      throw Error("Expected decodable audio-only streams");
  }
  const key = crypto.randomBytes(32),
    nonce = crypto.randomBytes(12),
    cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from("IAUD1:" + format));
  const body = Buffer.concat([
    cipher.update(bytes),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return {
    packet: [
      "IAUD1",
      format,
      key.toString("hex"),
      nonce.toString("hex"),
      body.toString("base64"),
    ].join(":"),
    bytes: bytes.length,
    sha256: sha(bytes),
    format,
  };
}
export function inspectProtectedAudio(source, { file = "app.js" } = {}) {
  const spans = [],
    issues = [];
  if (file.endsWith(".json")) {
    let envelope;
    try {
      envelope = JSON.parse(source);
    } catch {}
    if (envelope?.format === "IAUD1") {
      try {
        if (typeof envelope.packet !== "string") throw Error();
        readAudioPacket(envelope.packet);
      } catch {
        issues.push({
          code: "PROTECTED_AUDIO_INVALID",
          file,
          detail: "Audio data envelope has a missing or invalid packet",
        });
      }
    }
  }
  for (const hit of source.matchAll(
    /IAUD1:[A-Za-z0-9]+:[A-Za-z0-9]+:[A-Za-z0-9]+:[A-Za-z0-9+/=]+/g,
  )) {
    try {
      const decoded = readAudioPacket(hit[0]);
      spans.push({
        start: hit.index,
        end: hit.index + hit[0].length,
        file,
        format: decoded.format,
        bytes: decoded.bytes,
        sha256: decoded.sha256,
        authenticated: true,
      });
    } catch {
      issues.push({
        code: "PROTECTED_AUDIO_INVALID",
        file,
        index: hit.index,
        detail:
          "Audio packet failed authentication or original-container verification",
      });
    }
  }
  return { spans, issues };
}
// Only declared audio manifests are rewritten. Browser source entries remain ordinary URLs.
export function protectedAudioPlugin({ root, option } = {}) {
  const records = [],
    outputs = [],
    cache = new Map(),
    manifests = new Set();
  if (option && (typeof option !== "object" || Array.isArray(option)))
    throw Error("audioProtection must declare manifests and optional mode");
  const mode = option?.mode ?? "external";
  if (!["external", "inline"].includes(mode))
    throw Error("Invalid audioProtection.mode");
  if (
    option?.manifests !== undefined &&
    (!Array.isArray(option.manifests) || !option.manifests.length)
  )
    throw Error("audioProtection.manifests must be a nonempty array");
  function inside(relative) {
    const absolute = path.resolve(root, relative);
    if (
      !absolute.startsWith(path.resolve(root) + path.sep) ||
      fs.realpathSync(absolute) !== absolute
    )
      throw Error("Protected audio path outside project or linked");
    return absolute;
  }
  for (const manifest of option?.manifests ?? []) {
    if (typeof manifest !== "string") throw Error("Invalid audio manifest");
    manifests.add(inside(manifest));
  }
  function protect(file) {
    if (cache.has(file)) return cache.get(file);
    const format = path.extname(file).slice(1).toLowerCase(),
      sealed = sealAudio(fs.readFileSync(file), format);
    const output = "audio/" + sealed.sha256.slice(0, 24) + ".json";
    const metadata = { format, bytes: sealed.bytes };
    records.push({
      source: path.relative(root, file).replaceAll("\\", "/"),
      format,
      bytes: sealed.bytes,
      sha256: sealed.sha256,
      mode,
      ...(mode === "external" ? { output } : {}),
    });
    if (mode === "external")
      outputs.push({
        path: output,
        contents:
          JSON.stringify({ format: "IAUD1", packet: sealed.packet }) + "\n",
      });
    const helper = pathToFileURL(
        fileURLToPath(new URL("../src/protected-audio.mjs", import.meta.url)),
      ).href,
      aes = pathToFileURL(require.resolve("@noble/ciphers/aes.js")).href;
    const contents = `import {createProtectedAudio} from ${JSON.stringify(helper)};import {gcm} from ${JSON.stringify(aes)};export default createProtectedAudio(${JSON.stringify(mode === "external" ? { url: "./" + output } : sealed.packet)},(key,nonce,data,aad)=>gcm(key,nonce,aad).decrypt(data),${JSON.stringify(metadata)});`;
    cache.set(file, contents);
    return contents;
  }
  return {
    records,
    outputs,
    plugin: {
      name: "protected-audio",
      setup(build) {
        build.onResolve({ filter: /^protected-audio:/ }, (args) => ({
          path: inside(args.path.slice(16)),
          namespace: "protected-audio",
        }));
        build.onLoad(
          { filter: /.*/, namespace: "protected-audio" },
          (args) => ({
            contents: protect(args.path),
            loader: "js",
            resolveDir: root,
          }),
        );
        build.onLoad({ filter: /\.[cm]?js$/ }, (args) => {
          if (!manifests.has(args.path)) return;
          const source = fs.readFileSync(args.path, "utf8"),
            tree = parser().parse(source, {
              ecmaVersion: "latest",
              sourceType: "module",
            }),
            edits = [],
            imports = [],
            names = new Map(),
            stack = [{ node: tree }];
          while (stack.length) {
            const { node, parent, field } = stack.pop();
            const staticName =
              (field === "key" && !parent.computed) ||
              field === "source" ||
              parent?.directive;
            if (
              !staticName &&
              node.type === "Literal" &&
              typeof node.value === "string" &&
              /\.(?:mp3|m4a|wav)$/i.test(node.value)
            ) {
              const file = inside(node.value);
              let name = names.get(file);
              if (!name) {
                name = "__audio_" + sha(file).slice(0, 16);
                while (source.includes(name)) name += "_";
                names.set(file, name);
                imports.push(
                  `import ${name} from ${JSON.stringify("protected-audio:" + file)};`,
                );
              }
              edits.push({ start: node.start, end: node.end, text: name });
            }
            for (const [field, value] of Object.entries(node))
              if (Array.isArray(value)) {
                for (const child of value)
                  if (child?.type)
                    stack.push({ node: child, parent: node, field });
              } else if (value?.type)
                stack.push({ node: value, parent: node, field });
          }
          let contents = source;
          for (const edit of edits.sort((a, b) => b.start - a.start))
            contents =
              contents.slice(0, edit.start) +
              edit.text +
              contents.slice(edit.end);
          return {
            contents: imports.join("\n") + "\n" + contents,
            loader: "js",
            resolveDir: path.dirname(args.path),
          };
        });
      },
    },
  };
}
