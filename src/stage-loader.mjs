import { AssetLoader } from "./asset-loader.mjs";
import { mediaType, readMediaFile } from "./media-file.mjs";
import { ResourcePipeline } from "./resource-pipeline.mjs";

const stopped = (signal) =>
  signal.reason ?? new DOMException("Loading stopped", "AbortError");
const assertActive = (signal) => {
  if (signal.aborted) throw stopped(signal);
};
const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      reject(stopped(signal));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
  });

export function inspectVideoFrame(
  url,
  {
    signal,
    timeoutMs = 12000,
    makeVideo = () => document.createElement("video"),
  } = {},
) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(stopped(signal));
      return;
    }
    const video = makeVideo();
    let timeout,
      poll,
      finished = false;
    const finish = (error, info) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      clearInterval(poll);
      signal?.removeEventListener("abort", cancel);
      video.removeEventListener("loadeddata", check);
      video.removeEventListener("error", failed);
      try {
        video.removeAttribute("src");
        video.load();
      } catch {}
      if (error) reject(error);
      else resolve(info);
    };
    const cancel = () => finish(stopped(signal));
    const failed = () =>
      finish(
        Object.assign(new Error("Video first frame could not be decoded"), {
          code:
            video.error?.code === 4
              ? "VIDEO_UNSUPPORTED"
              : "VIDEO_DECODE_FAILED",
          mediaCode: video.error?.code,
        }),
      );
    const check = () => {
      if (video.error) {
        failed();
        return;
      }
      if (
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      ) {
        finish(null, {
          width: video.videoWidth,
          height: video.videoHeight,
          duration: video.duration,
        });
      }
    };
    signal?.addEventListener("abort", cancel, { once: true });
    video.addEventListener("loadeddata", check);
    video.addEventListener("error", failed);
    timeout = setTimeout(
      () =>
        finish(
          Object.assign(new Error("Video first frame timed out"), {
            code: "VIDEO_READY_TIMEOUT",
          }),
        ),
      timeoutMs,
    );
    poll = setInterval(check, 100);
    try {
      video.preload = "auto";
      video.muted = true;
      video.playsInline = true;
      video.src = url;
      video.load();
      check();
    } catch (error) {
      finish(error);
    }
  });
}

// Return the same verified bytes used for decoding, so the player needn't fetch again.
export function createStageLoader({
  files = {},
  fetcher = globalThis.fetch,
  acquire,
  concurrency = 3,
  backgroundConcurrency = 1,
  timeoutMs = 12000,
  maxFileBytes = 24 * 1024 * 1024,
  retryDelays = [300, 900],
  onChange,
  onProgress,
  makeVideo,
  makeImage,
  createUrl = (blob) => URL.createObjectURL(blob),
  revokeUrl = (url) => URL.revokeObjectURL(url),
} = {}) {
  const pipeline = new ResourcePipeline({
    concurrency,
    backgroundConcurrency,
    onChange,
  });
  const imageLoader = new AssetLoader({
    maxAttempts: 1,
    timeoutMs,
    imageFactory: makeImage,
  });
  const retained = new Map();
  let wanted = new Set(),
    currentFiles = [],
    nextFiles = [];

  function describe(file) {
    const {
      url = file,
      type = mediaType(url),
      bytes,
      sha256,
    } = Object.hasOwn(files, file) ? files[file] : {};
    if (
      typeof file !== "string" ||
      !file ||
      !type ||
      !/^(image|video)\//.test(type)
    )
      throw Error("Unsupported staged asset: " + file);
    if (
      bytes !== undefined &&
      (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > maxFileBytes)
    )
      throw Error("Invalid staged asset size: " + file);
    if (sha256 !== undefined && !/^[a-f\d]{64}$/i.test(sha256))
      throw Error("Invalid staged asset hash: " + file);
    return { file, url, type, bytes, sha256 };
  }

  async function download(spec, { signal }) {
    for (let attempt = 0; ; attempt++) {
      try {
        const blob = await readMediaFile(spec.url, {
          ...spec,
          fetcher,
          signal,
          cache: attempt ? "reload" : "default",
          idleMs: timeoutMs,
          maxBytes: maxFileBytes,
          onProgress: (progress) =>
            onProgress?.({ file: spec.file, ...progress }),
        });
        const url = createUrl(blob);
        return { url, bytes: blob.size, release: () => revokeUrl(url) };
      } catch (error) {
        assertActive(signal);
        if (
          attempt >= retryDelays.length ||
          [401, 403, 404, 410].includes(error.status)
        )
          throw error;
        await sleep(retryDelays[attempt], signal);
      }
    }
  }

  function forget(file) {
    pipeline.cancel(file);
    pipeline.release(file);
    retained.get(file)?.release();
    retained.delete(file);
  }

  function queue(spec, priority, retry) {
    const { file, type } = spec;
    pipeline.define(file, async (options) => {
      const { signal } = options,
        lease = await (acquire
          ? acquire(spec, options)
          : download(spec, options));
      try {
        assertActive(signal);
        const media = type.startsWith("video/")
          ? {
              firstFrame: await inspectVideoFrame(lease.url, {
                signal,
                timeoutMs,
                makeVideo,
              }),
            }
          : { image: await imageLoader.once(lease.url, { signal }) };
        assertActive(signal);
        const asset = {
          file,
          url: lease.url,
          bytes: lease.bytes ?? spec.bytes,
          ...media,
        };
        retained.set(file, { asset, release: () => lease.release() });
        return asset;
      } catch (error) {
        lease.release();
        throw error;
      }
    });
    return pipeline.ensure(file, { priority, retry }).then((asset) => {
      if (!wanted.has(file)) forget(file);
      return asset;
    });
  }

  function stage({ current = [], next = [], retry = false } = {}) {
    const currentSet = new Set(current),
      nextSet = new Set([...next].filter((file) => !currentSet.has(file)));
    const now = [...currentSet].map(describe),
      upcoming = [...nextSet].map(describe);
    if (pipeline.closed)
      throw new DOMException("Loading stopped", "AbortError");
    const previous = wanted;
    wanted = new Set([...currentSet, ...nextSet]);
    currentFiles = [...currentSet];
    nextFiles = [...nextSet];
    for (const file of previous) if (!wanted.has(file)) forget(file);
    const currentReady = Promise.all(now.map((spec) => queue(spec, 0, retry)));
    const nextReady = Promise.allSettled(
      upcoming.map((spec) => queue(spec, 10, retry)),
    );
    return { currentReady, nextReady };
  }

  return {
    pipeline,
    stage,
    get: (file) => retained.get(file)?.asset,
    retry: () => stage({ current: currentFiles, next: nextFiles, retry: true }),
    dispose() {
      pipeline.dispose();
      imageLoader.dispose();
      for (const entry of retained.values()) entry.release();
      retained.clear();
      wanted.clear();
      currentFiles = [];
      nextFiles = [];
    },
  };
}
