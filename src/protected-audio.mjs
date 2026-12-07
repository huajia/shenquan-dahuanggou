import { resolveAssetURL } from "./asset-revisions.mjs";
const stopped = (signal) => {
  if (signal?.aborted)
    throw signal.reason ?? new DOMException("Loading stopped", "AbortError");
};
function unhex(text) {
  if (text.length % 2 || /[^0-9a-f]/.test(text))
    throw Error("Invalid audio key bytes");
  return Uint8Array.from({ length: text.length / 2 }, (_, i) =>
    parseInt(text.slice(i * 2, i * 2 + 2), 16),
  );
}
export function openAudioPacket(packet, decrypt) {
  const parts = packet.split(":"),
    [version, format, keyText, nonceText, encoded] = parts;
  if (
    parts.length !== 5 ||
    version !== "IAUD1" ||
    !["mp3", "m4a", "wav"].includes(format) ||
    keyText.length !== 64 ||
    nonceText.length !== 24 ||
    !encoded ||
    encoded.length > 28 * 1024 * 1024 ||
    encoded.length % 4 ||
    /[^A-Za-z0-9+/=]/.test(encoded)
  )
    throw Error("Invalid audio packet");
  const binary = atob(encoded),
    bytes = Uint8Array.from(binary, (value) => value.charCodeAt(0)),
    key = unhex(keyText);
  try {
    return decrypt(
      key,
      unhex(nonceText),
      bytes,
      new Uint8Array([
        73,
        65,
        85,
        68,
        49,
        58,
        ...Array.from(format, (value) => value.charCodeAt(0)),
      ]),
    );
  } finally {
    key.fill(0);
  }
}
// This descriptor joins the caller's existing queue, timeout, cancellation and retry.
// No decryption or audio decoding happens on import or on the play() path.
export function createProtectedAudio(source, decrypt, { format, bytes } = {}) {
  if (
    !["mp3", "m4a", "wav"].includes(format) ||
    !Number.isSafeInteger(bytes) ||
    bytes <= 0
  )
    throw Error("Invalid audio metadata");
  return Object.freeze({
    format,
    bytes,
    protectedAudio: true,
    async loadBytes({
      fetcher = globalThis.fetch,
      signal,
      cache = "default",
    } = {}) {
      stopped(signal);
      let packet;
      if (typeof source === "string") packet = source;
      else {
        const response = await fetcher.call(
          globalThis,
          resolveAssetURL(source.url),
          { signal, cache },
        );
        if (!response.ok) throw Error("Audio data load failed");
        const envelope = await response.json();
        stopped(signal);
        if (envelope.format !== "IAUD1" || typeof envelope.packet !== "string")
          throw Error("Invalid audio envelope");
        packet = envelope.packet;
      }
      stopped(signal);
      if (packet.split(":", 2)[1] !== format)
        throw Error("Audio format mismatch");
      const plain = openAudioPacket(packet, decrypt);
      stopped(signal);
      if (plain.byteLength !== bytes) throw Error("Audio length mismatch");
      return plain.byteOffset === 0 &&
        plain.byteLength === plain.buffer.byteLength
        ? plain.buffer
        : plain.buffer.slice(
            plain.byteOffset,
            plain.byteOffset + plain.byteLength,
          );
    },
  });
}
