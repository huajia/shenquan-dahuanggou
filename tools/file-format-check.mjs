const sig = (b, s, at = 0) =>
  b.subarray(at, at + s.length).toString("latin1") === s;
function isoBoxes(b) {
  let at = 0,
    types = [];
  while (at < b.length) {
    if (b.length - at < 8) return null;
    let size = b.readUInt32BE(at),
      head = 8;
    if (size === 1) {
      if (b.length - at < 16) return null;
      const large = b.readBigUInt64BE(at + 8);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      size = Number(large);
      head = 16;
    }
    if (size === 0) size = b.length - at;
    if (size < head || at + size > b.length) return null;
    types.push(b.toString("latin1", at + 4, at + 8));
    at += size;
  }
  return types;
}
function xmlRoot(text) {
  let stack = [],
    root = null,
    seenRoot = false,
    i = 0;
  while (i < text.length) {
    const at = text.indexOf("<", i);
    if (at < 0) {
      if (!stack.length && text.slice(i).trim()) return null;
      break;
    }
    if (!stack.length && text.slice(i, at).trim()) return null;
    if (text.startsWith("<!--", at)) {
      const end = text.indexOf("-->", at + 4);
      if (end < 0) return null;
      i = end + 3;
      continue;
    }
    if (text.startsWith("<![CDATA[", at)) {
      if (!stack.length) return null;
      const end = text.indexOf("]]>", at + 9);
      if (end < 0) return null;
      i = end + 3;
      continue;
    }
    if (text.startsWith("<?", at)) {
      const end = text.indexOf("?>", at + 2);
      if (end < 0) return null;
      i = end + 2;
      continue;
    }
    let end = at + 1,
      quote = null,
      brackets = 0;
    for (; end < text.length; end++) {
      const ch = text[end];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "[") brackets++;
      else if (ch === "]") brackets--;
      else if (ch === ">" && !brackets) break;
    }
    if (end === text.length) return null;
    const body = text.slice(at + 1, end).trim();
    if (/^!DOCTYPE\b/i.test(body)) {
      if (root) return null;
      i = end + 1;
      continue;
    }
    const close = body.startsWith("/"),
      name = body.match(
        close ? /^\/([\w:.-]+)\s*$/ : /^([\w:.-]+)(?:\s|\/|$)/,
      )?.[1];
    if (!name) return null;
    if (close) {
      if (stack.pop() !== name) return null;
    } else {
      if (!stack.length) {
        if (seenRoot) return null;
        root = name;
        seenRoot = true;
      }
      if (!body.endsWith("/")) stack.push(name);
    }
    i = end + 1;
  }
  return stack.length ? null : root;
}
function riff(b, kind) {
  if (
    b.length < 12 ||
    !sig(b, "RIFF") ||
    !sig(b, kind, 8) ||
    b.readUInt32LE(4) + 8 !== b.length
  )
    return null;
  let at = 12,
    types = [];
  while (at < b.length) {
    if (at + 8 > b.length) return null;
    const n = b.readUInt32LE(at + 4);
    if (at + 8 + n > b.length) return null;
    types.push(b.toString("latin1", at, at + 4));
    at += 8 + n + (n % 2);
  }
  return at === b.length ? types : null;
}
function png(b) {
  if (
    b.length < 33 ||
    !b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return false;
  let at = 8,
    first = true,
    data = false;
  while (at + 12 <= b.length) {
    const n = b.readUInt32BE(at),
      type = b.toString("latin1", at + 4, at + 8);
    if (at + n + 12 > b.length) return false;
    if (
      first &&
      (type !== "IHDR" ||
        n !== 13 ||
        !b.readUInt32BE(at + 8) ||
        !b.readUInt32BE(at + 12))
    )
      return false;
    first = false;
    if (type === "IDAT") data = true;
    at += 12 + n;
    if (type === "IEND") return n === 0 && data && at === b.length;
  }
  return false;
}
function mp3(b) {
  let at = 0;
  if (sig(b, "ID3")) {
    if (b.length < 10 || [...b.subarray(6, 10)].some((x) => x & 128))
      return false;
    at = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]);
    if (b[5] & 16) at += 10;
  }
  for (let p = at; p < Math.min(b.length - 4, at + 4096); p++) {
    const a = b[p],
      v = b[p + 1],
      f = b[p + 2];
    if (a !== 255 || (v & 224) !== 224) continue;
    const version = (v >> 3) & 3,
      layer = (v >> 1) & 3,
      rate = (f >> 4) & 15,
      sample = (f >> 2) & 3;
    if (
      version === 1 ||
      layer === 0 ||
      rate === 0 ||
      rate === 15 ||
      sample === 3
    )
      continue;
    const table =
        version === 3
          ? {
              3: [
                0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416,
                448,
              ],
              2: [
                0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320,
                384,
              ],
              1: [
                0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256,
                320,
              ],
            }
          : {
              3: [
                0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224,
                256,
              ],
              2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
              1: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
            },
      hz =
        [44100, 48000, 32000][sample] /
        (version === 3 ? 1 : version === 2 ? 2 : 4),
      kb = table[layer][rate],
      pad = (f >> 1) & 1,
      len =
        layer === 3
          ? (Math.floor((12 * kb * 1000) / hz) + pad) * 4
          : Math.floor(
              ((layer === 1 && version !== 3 ? 72 : 144) * kb * 1000) / hz,
            ) + pad;
    if (p + len <= b.length) return true;
  }
  return false;
}
export const textExtensions = new Set([
  ".html",
  ".js",
  ".css",
  ".svg",
  ".json",
  ".txt",
  ".xml",
]);
// Structural recognition, not a codec decoder or an assertion of native support.
export function checkFileFormat(ext, bytes) {
  const b = Buffer.from(bytes);
  if (!b.length) return { ok: false, reason: "Empty file" };
  let text;
  if (textExtensions.has(ext)) {
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(b);
    } catch {
      return { ok: false, reason: "Text is not valid UTF-8" };
    }
    if (
      text.includes("\0") ||
      b.subarray(0, 4).equals(Buffer.from([127, 69, 76, 70])) ||
      sig(b, "MZ") ||
      sig(b, "PK\x03\x04")
    )
      return {
        ok: false,
        reason: "Binary content disguised as a text extension",
      };
    if (ext === ".json") {
      try {
        JSON.parse(text.replace(/^\uFEFF/, ""));
      } catch {
        return { ok: false, reason: "Invalid JSON" };
      }
    }
    if (ext === ".svg" || ext === ".xml") {
      const root = xmlRoot(text.replace(/^\uFEFF/, ""));
      if (!root || (ext === ".svg" && root !== "svg"))
        return {
          ok: false,
          reason:
            ext === ".svg"
              ? "Not a structurally valid SVG document"
              : "Unbalanced or missing XML root",
        };
    }
    return { ok: true, kind: "utf8-text", text };
  }
  let ok = false,
    kind = ext.slice(1);
  if (ext === ".png") ok = png(b);
  else if (ext === ".jpg" || ext === ".jpeg")
    ok =
      b.length > 4 &&
      b[0] === 255 &&
      b[1] === 216 &&
      b[2] === 255 &&
      b.lastIndexOf(Buffer.from([255, 217])) > 2;
  else if (ext === ".gif")
    ok =
      b.length >= 14 &&
      (sig(b, "GIF87a") || sig(b, "GIF89a")) &&
      b.readUInt16LE(6) > 0 &&
      b.readUInt16LE(8) > 0 &&
      b.lastIndexOf(59) >= 13;
  else if (ext === ".webp") {
    const types = riff(b, "WEBP");
    ok = !!types?.some((t) => ["VP8 ", "VP8L", "VP8X"].includes(t));
  } else if (ext === ".wav") {
    const types = riff(b, "WAVE");
    ok = !!types?.includes("fmt ") && types.includes("data");
  } else if (ext === ".mp3") ok = mp3(b);
  else if (ext === ".m4a" || ext === ".mp4") {
    const types = isoBoxes(b);
    ok =
      !!types?.includes("ftyp") &&
      types.includes("moov") &&
      types.includes("mdat");
  } else if (ext === ".woff" || ext === ".woff2")
    ok =
      b.length >= (ext === ".woff" ? 44 : 48) &&
      sig(b, ext === ".woff" ? "wOFF" : "wOF2") &&
      b.readUInt32BE(8) === b.length &&
      b.readUInt16BE(12) > 0;
  else
    return { ok: false, reason: "No format recognizer for extension " + ext };
  return ok
    ? { ok: true, kind }
    : {
        ok: false,
        reason: "File content/container structure does not match " + ext,
      };
}
