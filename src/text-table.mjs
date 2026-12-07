// Data only. The caller supplies authenticated decryption, never code execution.
export function openTextTable(packet, decrypt) {
  const parts = packet.split(":");
  if (
    parts.length !== 4 ||
    parts[0] !== "ITXT1" ||
    parts[1].length !== 64 ||
    parts[2].length !== 24 ||
    parts[3].length < 32 ||
    parts[3].length > 32 * 1024 * 1024
  )
    throw Error("Invalid text packet");
  const bytes = (value) => {
    if (value.length % 2 || /[^0-9a-f]/.test(value))
      throw Error("Invalid text bytes");
    const out = new Uint8Array(value.length / 2);
    for (let i = 0; i < out.length; i++)
      out[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
    return out;
  };
  const key = bytes(parts[1]),
    nonce = bytes(parts[2]);
  let plain;
  try {
    plain = decrypt(
      key,
      nonce,
      bytes(parts[3]),
      new Uint8Array([73, 84, 88, 84, 49]),
    );
    const json =
      typeof TextDecoder === "function"
        ? new TextDecoder("utf-8", { fatal: true }).decode(plain)
        : decodeURIComponent(
            Array.from(
              plain,
              (value) => "%" + value.toString(16).padStart(2, "0"),
            ).join(""),
          );
    const table = JSON.parse(json);
    if (
      !Array.isArray(table) ||
      table.length > 100000 ||
      table.some((value) => typeof value !== "string")
    )
      throw Error("Invalid text table");
    return Object.freeze(table);
  } finally {
    key.fill(0);
    plain?.fill(0);
  }
}
