import { contentHash } from "./content-hash.mjs";
import { resolveAssetURL } from "./asset-revisions.mjs";

const mediaTypes = {
  mp4: "video/mp4",
  webm: "video/webm",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  avif: "image/avif",
  webp: "image/webp",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  json: "application/json",
};
export const mediaType = (url) =>
  mediaTypes[url.split(/[?#]/, 1)[0].split(".").pop().toLowerCase()];
const failure = (code, message, detail) =>
  Object.assign(new Error(message), { code, ...detail });
const assertActive = (signal) => {
  if (signal?.aborted)
    throw signal.reason ?? new DOMException("Loading stopped", "AbortError");
};

export async function verifyMediaFile(blob, { bytes, sha256 } = {}, signal) {
  assertActive(signal);
  if (!blob.size || (bytes !== undefined && bytes !== blob.size)) return false;
  if (!sha256) return true;
  const buffer = await blob.arrayBuffer();
  assertActive(signal);
  const hash = await contentHash(buffer, { signal });
  assertActive(signal);
  return hash === sha256.toLowerCase();
}

export async function readMediaFile(
  url,
  {
    bytes,
    sha256,
    type = mediaType(url),
    signal,
    fetcher = globalThis.fetch,
    cache = "default",
    idleMs = 12000,
    maxBytes = 24 * 1024 * 1024,
    onProgress = () => {},
  } = {},
) {
  assertActive(signal);
  const controller = new AbortController();
  let timer,
    reader,
    received = 0,
    total = bytes ?? 0,
    phase = "headers",
    status;
  const timeout = () =>
    failure("MEDIA_IDLE_TIMEOUT", "Media download stalled: " + url);
  const reset = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(timeout()), idleMs);
  };
  const cancel = () => controller.abort(signal.reason);
  signal?.addEventListener("abort", cancel, { once: true });
  const limit = Math.min(bytes ?? maxBytes, maxBytes);
  const checkSize = (size) => {
    if (size > limit)
      throw failure(
        "MEDIA_INTEGRITY_FAILED",
        "Media exceeds expected size: " + url,
      );
  };
  const publish = (loaded, phase) => {
    try {
      onProgress({ loaded, total, phase });
    } catch {}
  };
  try {
    checkSize(bytes ?? 0);
    reset();
    const response = await fetcher(resolveAssetURL(url), {
      signal: controller.signal,
      cache,
      credentials: "same-origin",
    });
    assertActive(controller.signal);
    status = response.status;
    if (!response.ok || status === 206)
      throw failure(
        "MEDIA_HTTP_FAILED",
        "Incomplete HTTP response: " + status,
        { status },
      );
    phase = "body";
    reset();
    const headers = response.headers;
    const length = Number(headers.get("content-length")) || 0;
    const encoding = headers.get("content-encoding");
    const decodedLength = !encoding || encoding === "identity" ? length : 0;
    total = bytes ?? decodedLength;
    checkSize(decodedLength);
    publish(0, "loading");
    const mime =
      type || headers.get("content-type") || "application/octet-stream";
    let blob;
    if (response.body?.getReader) {
      reader = response.body.getReader();
      const chunks = [];
      let last = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        checkSize(received);
        chunks.push(value);
        reset();
        if (Date.now() - last >= 80) {
          last = Date.now();
          publish(received, "loading");
        }
      }
      blob = new Blob(chunks, { type: mime });
    } else {
      const downloaded = await response.blob();
      blob =
        downloaded.type === mime
          ? downloaded
          : downloaded.slice(0, downloaded.size, mime);
      received = blob.size;
      checkSize(received);
    }
    assertActive(controller.signal);
    clearTimeout(timer);
    phase = "integrity";
    publish(received, "verifying");
    if (
      !(await verifyMediaFile(
        blob,
        { bytes: bytes ?? (decodedLength || undefined), sha256 },
        signal,
      ))
    ) {
      throw failure(
        "MEDIA_INTEGRITY_FAILED",
        "Media file failed verification: " + url,
      );
    }
    return blob;
  } catch (error) {
    const cause = controller.signal.reason ?? error;
    if (signal?.aborted) throw cause;
    const code =
      typeof cause?.code === "string" ? cause.code : "MEDIA_DOWNLOAD_FAILED";
    throw failure(code, cause?.message ?? String(cause), {
      cause,
      status,
      received,
      phase,
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    if (phase !== "integrity" && !controller.signal.aborted) controller.abort();
    if (reader) {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
}
