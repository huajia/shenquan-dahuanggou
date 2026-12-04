// Use on genuine UTF-8 JSON model data at build time. Byte content changes
// only by removing insignificant JSON whitespace. A BOM, if present, stays.
export function compactModelJson(bytes) {
  if (!(bytes instanceof Uint8Array))
    throw TypeError("Expected UTF-8 model bytes");
  const text = new TextDecoder("utf-8", {
    fatal: true,
    ignoreBOM: true,
  }).decode(bytes);
  JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  let quoted = false,
    escaped = false,
    start = 0;
  const parts = [];
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') {
      quoted = true;
    } else if (
      char === " " ||
      char === "\t" ||
      char === "\n" ||
      char === "\r"
    ) {
      if (start < i) parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return Buffer.from(parts.join(""), "utf8");
}
