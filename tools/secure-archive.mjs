import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const scrypt = promisify(crypto.scrypt);
const formats = new Map([
  ["IQARCH1\0", 32768],
  ["IQARCH2\0", 131072],
]);
const current = "IQARCH2\0";
const headerLength = 36,
  tagLength = 16;

function formatOf(header) {
  const name = header.subarray(0, 8).toString("latin1");
  if (header.length !== headerLength || !formats.has(name))
    throw Error("Invalid encrypted archive header");
  return name;
}

function makeHeader() {
  return Buffer.concat([
    Buffer.from(current),
    crypto.randomBytes(16),
    crypto.randomBytes(12),
  ]);
}

async function makeCipher(header, password, decrypt = false) {
  const N = formats.get(formatOf(header));
  if (typeof password !== "string" || Buffer.byteLength(password) < 16) {
    throw Error(
      "ENGINE_ARCHIVE_PASSWORD must contain at least 16 UTF-8 bytes; never pass it on the command line",
    );
  }
  const secret = Buffer.from(password);
  let key;
  try {
    key = await scrypt(secret, header.subarray(8, 24), 32, {
      N,
      r: 8,
      p: 1,
      maxmem: 2 * N * 1024,
    });
    const create = decrypt ? crypto.createDecipheriv : crypto.createCipheriv;
    const cipher = create("aes-256-gcm", key, header.subarray(24), {
      authTagLength: tagLength,
    });
    cipher.setAAD(header);
    return cipher;
  } finally {
    key?.fill(0);
    secret.fill(0);
  }
}

export async function encryptArchive(bytes, password) {
  const header = makeHeader(),
    cipher = await makeCipher(header, password);
  return Buffer.concat([
    header,
    cipher.update(bytes),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

export async function decryptArchive(bytes, password) {
  if (bytes.length < headerLength + tagLength)
    throw Error("Invalid encrypted archive header");
  const decipher = await makeCipher(
    bytes.subarray(0, headerLength),
    password,
    true,
  );
  decipher.setAuthTag(bytes.subarray(-tagLength));
  const clear = decipher.update(bytes.subarray(headerLength, -tagLength));
  try {
    decipher.final(); // GCM emits no final plaintext. Authenticate before exposing the buffer.
    return clear;
  } catch (error) {
    clear.fill(0);
    throw error;
  }
}

export async function protectFile({
  mode = "encrypt",
  input,
  output,
  password = process.env.ENGINE_ARCHIVE_PASSWORD,
} = {}) {
  if (!["encrypt", "decrypt"].includes(mode))
    throw Error("Select encrypt or decrypt");
  const source = path.resolve(input),
    target = path.resolve(output);
  if (
    await fs.lstat(target).then(
      () => true,
      (error) => {
        if (error.code === "ENOENT") return false;
        throw error;
      },
    )
  )
    throw Error("Output must be a new file outside the input");
  const reader = await fs.open(source, "r");
  let clear,
    writer,
    temp,
    inputBytes = 0,
    outputBytes = 0,
    format = current;
  try {
    // Keep restored bytes in memory until GCM authenticates the complete file.
    if (mode === "decrypt") {
      const data = await reader.readFile();
      inputBytes = data.length;
      clear = await decryptArchive(data, password);
      format = formatOf(data.subarray(0, headerLength));
    }
    const header = mode === "encrypt" ? makeHeader() : null;
    const cipher = header && (await makeCipher(header, password));
    await fs.mkdir(path.dirname(target), { recursive: true });
    const candidate = path.join(
      path.dirname(target),
      ".archive-" + crypto.randomUUID() + ".tmp",
    );
    writer = await fs.open(candidate, "wx", 0o600);
    temp = candidate;
    if (cipher) {
      await writer.writeFile(header);
      for await (const chunk of reader.createReadStream({ autoClose: false })) {
        inputBytes += chunk.length;
        await writer.writeFile(cipher.update(chunk));
      }
      await writer.writeFile(
        Buffer.concat([cipher.final(), cipher.getAuthTag()]),
      );
    } else {
      await writer.writeFile(clear);
    }
    outputBytes = (await writer.stat()).size;
    await writer.sync();
    await writer.close();
    writer = undefined;
    // Publish only the complete file. link() fails if a concurrent writer won.
    try {
      await fs.link(temp, target);
    } catch (error) {
      // FAT/exFAT cannot hard-link. Preserve exclusive creation on those volumes.
      if (!["ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EPERM"].includes(error.code))
        throw error;
      await fs.copyFile(temp, target, fs.constants.COPYFILE_EXCL);
    }
    return {
      mode,
      inputBytes,
      outputBytes,
      output: target,
      algorithm: "AES-256-GCM",
      kdf: "scrypt-N" + formats.get(format) + "-r8-p1",
      uploadable: false,
    };
  } finally {
    clear?.fill(0);
    try {
      await writer?.close();
    } finally {
      try {
        if (temp) await fs.unlink(temp);
      } finally {
        await reader.close();
      }
    }
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const [mode, input, output] = process.argv.slice(2);
    if (!mode || !input || !output)
      throw Error(
        "Usage: node secure-archive.mjs encrypt|decrypt INPUT OUTPUT; password from ENGINE_ARCHIVE_PASSWORD",
      );
    console.log(
      JSON.stringify(await protectFile({ mode, input, output }), null, 2),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
