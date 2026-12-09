import { printCapabilityWarnings } from "./platform-capability-check.mjs";
import { runtimeFiles } from "./runtime-files.mjs";
import { policyFor, auditRelease } from "./release-audit.mjs";
import { prepareStrongZip } from "./strong-zip.mjs";
import { encodeZipEntry } from "./zip-entry.mjs";
import { requireReleaseMilestone } from "./release-milestone.mjs";
import { auditMedia } from "./qa/media-audit.mjs";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const root = path.resolve(process.argv[2] ?? "dist"),
  target = path.resolve(process.argv[3] ?? "release.zip"),
  reportPath = target + ".audit.json";
const args = process.argv.slice(4),
  profileAt = args.indexOf("--profile"),
  profile = profileAt < 0 ? "iqiyi" : args[profileAt + 1],
  packagePolicy = policyFor(profile);
const milestone = requireReleaseMilestone(args);
if (target === root || target.startsWith(root + path.sep))
  throw Error("ZIP must be outside runtime directory");
// Check every content/format rule before doing slow compression. Only the size
// calculation can wait for the stronger conventional DEFLATE candidates.
const before = auditRelease(root, {
    archiveName: target,
    policy: packagePolicy,
  }),
  blocking = before.issues.filter((i) => i.code !== "SIZE_LIMIT");
fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.writeFileSync(reportPath, JSON.stringify(before, null, 2));
if (blocking.length)
  throw Error("Release audit rejected package: " + JSON.stringify(blocking));
printCapabilityWarnings(before.warnings);
const standardZipBytes =
  22 +
  runtimeFiles(root).reduce(
    (sum, file) =>
      sum +
      76 +
      Buffer.byteLength(file.name) * 2 +
      encodeZipEntry(file.data, { strong: false }).data.length,
    0,
  );
console.log(
  "Preparing standard Zopfli DEFLATE candidates (two workers, cached by SHA256)…",
);
const strong = prepareStrongZip(
  root,
  before.fileHashes,
  target + ".compression.json",
);
const audit = spawnSync(
  process.execPath,
  [
    fileURLToPath(new URL("./release-audit.mjs", import.meta.url)),
    root,
    reportPath,
    target,
    profile,
  ],
  { encoding: "utf8" },
);
if (audit.status !== 0)
  throw Error("Release audit rejected package: " + audit.stdout + audit.stderr);
const media = auditMedia(root, target + ".encoding.json");
if (!media.passed)
  throw Error(
    "Actual media encoding rejected package: " + JSON.stringify(media.findings),
  );
const structural = JSON.parse(fs.readFileSync(reportPath, "utf8"));
if (
  media.files.length !== structural.fileHashes.length ||
  media.files.some((f) => {
    const previous = structural.fileHashes.find((p) => p.path === f.file);
    return (
      !previous || previous.sha256 !== f.sha256 || previous.bytes !== f.bytes
    );
  })
)
  throw Error("Runtime changed between structural audit and decoder audit");
const table = Uint32Array.from({ length: 256 }, (_, v) => {
  for (let k = 0; k < 8; k++) v = v & 1 ? (v >>> 1) ^ 0xedb88320 : v >>> 1;
  return v >>> 0;
});
const crc = (b) => {
  let c = 0xffffffff;
  for (const x of b) c = (c >>> 8) ^ table[(c ^ x) & 255];
  return (c ^ 0xffffffff) >>> 0;
};
const hash = (b) => crypto.createHash("sha256").update(b).digest("hex");
const files = runtimeFiles(root),
  approved = JSON.parse(fs.readFileSync(reportPath, "utf8"));
if (
  files.length !== approved.fileHashes.length ||
  files.some((f) => {
    const a = approved.fileHashes.find((a) => a.path === f.name);
    return !a || a.bytes !== f.data.length || a.sha256 !== hash(f.data);
  })
)
  throw Error("Package contents changed after audit; refusing to create ZIP");
let offset = 0;
const locals = [],
  centrals = [],
  items = [];
for (const f of files) {
  const name = Buffer.from(f.name),
    { method, data } = encodeZipEntry(f.data),
    checksum = crc(f.data);
  const h = Buffer.alloc(30),
    c = Buffer.alloc(46);
  h.writeUInt32LE(0x04034b50);
  h.writeUInt16LE(20, 4);
  h.writeUInt16LE(0x800, 6);
  h.writeUInt16LE(method, 8);
  h.writeUInt16LE(0x5821, 12);
  h.writeUInt32LE(checksum, 14);
  h.writeUInt32LE(data.length, 18);
  h.writeUInt32LE(f.data.length, 22);
  h.writeUInt16LE(name.length, 26);
  c.writeUInt32LE(0x02014b50);
  c.writeUInt16LE(20, 4);
  c.writeUInt16LE(20, 6);
  c.writeUInt16LE(0x800, 8);
  c.writeUInt16LE(method, 10);
  c.writeUInt16LE(0x5821, 14);
  c.writeUInt32LE(checksum, 16);
  c.writeUInt32LE(data.length, 20);
  c.writeUInt32LE(f.data.length, 24);
  c.writeUInt16LE(name.length, 28);
  c.writeUInt32LE(offset, 42);
  const decoded = method === 0 ? data : zlib.inflateRawSync(data);
  if (!decoded.equals(f.data) || crc(decoded) !== checksum)
    throw Error("CRC round trip failed: " + f.name);
  locals.push(h, name, data);
  centrals.push(c, name);
  offset += h.length + name.length + data.length;
  items.push({
    path: f.name,
    method,
    compressedBytes: data.length,
    bytes: f.data.length,
    sha256: hash(f.data),
    crc: checksum.toString(16).padStart(8, "0"),
  });
}
const central = Buffer.concat(centrals),
  end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(central.length, 12);
end.writeUInt32LE(offset, 16);
const zip = Buffer.concat([...locals, central, end]);
if (zip.length !== structural.zipBytes)
  throw Error("ZIP size differs from the structural audit");
if (zip.length > packagePolicy.official.maxBytes)
  throw Error("ZIP exceeds limit");
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, zip);

const result = {
  platformCapabilities: approved.platformCapabilities,
  capabilityWarnings: approved.warnings,
  capabilityReport: path.basename(reportPath),
  releaseMilestone: { ...milestone.record, recordSha256: milestone.sha256 },
  compression: {
    encoder: strong.encoder,
    methods: [0, 8],
    standardZipBytes,
    savedBytes: standardZipBytes - zip.length,
  },
  excludedRootDirectories: [],
  authorizationFilesIncluded: true,
  zip: path.basename(target),
  bytes: zip.length,
  unpackedBytes: items.reduce((a, b) => a + b.bytes, 0),
  sha256: hash(zip),
  crcRoundTrip: true,
  files: items,
};
fs.writeFileSync(target + ".manifest.json", JSON.stringify(result, null, 2));
console.log(JSON.stringify({ ...result, files: items.length }, null, 2));
