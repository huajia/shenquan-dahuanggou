import { createHash } from "node:crypto";
// Build-time only: hash relative public inputs, never a user's absolute path.
export function releaseFingerprint({ prefix, version, files }) {
  if (
    typeof prefix !== "string" ||
    typeof version !== "string" ||
    !/^[A-Za-z0-9_.-]{1,20}$/.test(prefix) ||
    !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(version) ||
    !Array.isArray(files) ||
    !files.length
  )
    throw Error("Invalid release identity");
  const seen = new Set(),
    entries = files
      .map((f) => {
        const name = f.path.replaceAll("\\", "/");
        if (
          !name ||
          name.startsWith("/") ||
          name.split("/").some((p) => p === ".." || p === "." || !p) ||
          name.includes(":") ||
          seen.has(name) ||
          !(f.bytes instanceof Uint8Array)
        )
          throw Error("Invalid release input");
        seen.add(name);
        return { name, bytes: f.bytes };
      })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    hash = createHash("sha256");
  const add = (bytes) => {
    hash.update(String(bytes.length) + ":");
    hash.update(bytes);
  };
  add(Buffer.from(prefix));
  add(Buffer.from(version));
  for (const f of entries) {
    add(Buffer.from(f.name));
    add(f.bytes);
  }
  const sourceHash = hash.digest("hex");
  return {
    id: prefix + "-" + version + "-" + sourceHash.slice(0, 12),
    version,
    sourceHash,
    files: entries.length,
  };
}
