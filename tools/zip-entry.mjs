import { deflateRawSync, constants } from "node:zlib";
import { inflateRawSync } from "node:zlib";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
export const strongZipCache = fileURLToPath(
  new URL("../work/strong-zip-cache/", import.meta.url),
);
export const strongZipVersion = "zopfli-0.4.3-i5";

// Standard ZIP methods only. Start with STORE so ties require no inflation.
export const zipDeflateOptions = Object.freeze({ level: 9 });
export function encodeZipEntry(
  bytes,
  { strong = true, cache = strongZipCache } = {},
) {
  let best = { method: 0, data: bytes };
  const candidates = [
    zipDeflateOptions,
    { level: 9, memLevel: 9 },
    { level: 9, strategy: constants.Z_FILTERED },
  ];
  for (const options of candidates) {
    const data = deflateRawSync(bytes, options);
    if (data.length < best.data.length) best = { method: 8, data };
  }
  if (strong) {
    const sha = crypto.createHash("sha256").update(bytes).digest("hex"),
      file = path.join(cache, strongZipVersion + "-" + sha + ".deflate");
    if (fs.existsSync(file)) {
      const data = fs.readFileSync(file);
      if (!inflateRawSync(data).equals(bytes))
        throw Error("Strong ZIP cache round trip failed: " + sha);
      if (data.length < best.data.length)
        best = { method: 8, data, encoder: strongZipVersion };
    }
  }
  return best;
}
