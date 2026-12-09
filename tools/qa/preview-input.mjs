import { deflateRawSync, crc32 } from "node:zlib";
import crypto from "node:crypto";
import { runtimeFiles } from "../runtime-files.mjs";

// In-memory transport for the upstream preview's File/ZIP input. No release,
// delivery file, rebuild, version change, or upload is involved.
export function previewInput(runtime) {
  const files = runtimeFiles(runtime);
  let offset = 0;
  const locals = [],
    centrals = [];
  if (files.length > 65535) throw Error("Preview input has too many files");
  for (const file of files) {
    const name = Buffer.from(file.name),
      data = deflateRawSync(file.data),
      crc = crc32(file.data),
      h = Buffer.alloc(30),
      c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x800, 6);
    h.writeUInt16LE(8, 8);
    h.writeUInt16LE(0x21, 12);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(data.length, 18);
    h.writeUInt32LE(file.data.length, 22);
    h.writeUInt16LE(name.length, 26);
    c.writeUInt32LE(0x02014b50);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x800, 8);
    c.writeUInt16LE(8, 10);
    c.writeUInt16LE(0x21, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(file.data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    locals.push(h, name, data);
    centrals.push(c, name);
    offset += h.length + name.length + data.length;
  }
  const central = Buffer.concat(centrals),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  const bytes = Buffer.concat([...locals, central, end]);
  return {
    bytes,
    sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
    files: files.map((f) => ({
      path: f.name,
      sha256: crypto.createHash("sha256").update(f.data).digest("hex"),
    })),
  };
}
