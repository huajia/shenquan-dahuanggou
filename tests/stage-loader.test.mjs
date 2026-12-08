import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createStageLoader } from "../src/stage-loader.mjs";
import { readMediaFile } from "../src/media-file.mjs";

const tick = () => new Promise((resolve) => setImmediate(resolve));
const digest = (text) => createHash("sha256").update(text).digest("hex");
class FrameProbe extends EventTarget {
  readyState = 0;
  load() {
    if (!this.src) return;
    this.readyState = 1;
    this.dispatchEvent(new Event("loadeddata"));
  }
  frame() {
    Object.assign(this, {
      readyState: 2,
      videoWidth: 320,
      videoHeight: 180,
      duration: 2,
    });
    this.dispatchEvent(new Event("loadeddata"));
  }
  removeAttribute() {
    this.src = "";
  }
}
const makeImage = () => ({
  complete: true,
  naturalWidth: 20,
  set src(url) {
    this.url = url;
    queueMicrotask(() => this.onload?.());
  },
  decode() {
    return Promise.resolve();
  },
});

test(
  "next video verifies the complete file and waits for a decoded frame, then promotes without a second request",
  { timeout: 5000 },
  async () => {
    const requests = [],
      revoked = [],
      video = new FrameProbe(),
      progress = [];
    // Hash verification is asynchronous; event-loop turns are not a completion signal.
    const sourceAssigned = new Promise((resolve) =>
      video.addEventListener("loadeddata", resolve, { once: true }),
    );
    const loader = createStageLoader({
      files: { "next.mp4": { bytes: 4, sha256: digest("good") } },
      fetcher: async (url, { cache }) => {
        requests.push([url, cache]);
        return new Response(
          url === "next.mp4"
            ? cache === "default"
              ? "evil"
              : "good"
            : "image",
        );
      },
      retryDelays: [0],
      makeVideo: () => video,
      makeImage,
      createUrl: (blob) => "blob:" + blob.type,
      revokeUrl: (url) => revoked.push(url),
      onProgress: (row) => progress.push(row),
    });
    try {
      const stage = loader.stage({
        current: ["now.webp"],
        next: ["next.mp4", "next.mp4"],
      });
      assert.equal((await stage.currentReady)[0].image.naturalWidth, 20);
      await sourceAssigned;
      assert.ok(video.src);
      assert.equal(loader.get("next.mp4"), undefined);
      assert.deepEqual(
        requests.filter(([url]) => url === "next.mp4"),
        [
          ["next.mp4", "default"],
          ["next.mp4", "reload"],
        ],
      );
      assert.ok(
        progress.some(
          (row) => row.file === "next.mp4" && row.phase === "verifying",
        ),
      );
      const promoted = loader.stage({
        current: ["next.mp4"],
        next: ["later.webp"],
      });
      video.frame();
      const [clip] = await promoted.currentReady;
      assert.deepEqual(clip.firstFrame, {
        width: 320,
        height: 180,
        duration: 2,
      });
      assert.equal((await stage.nextReady)[0].value, clip);
      assert.equal(loader.get("next.mp4"), clip);
      assert.equal(video.src, "");
      assert.equal((await promoted.nextReady)[0].status, "fulfilled");
      assert.equal(requests.filter(([url]) => url === "next.mp4").length, 2);
      assert.ok(revoked.includes("blob:image/webp"));
    } finally {
      loader.dispose();
    }
    assert.ok(revoked.includes("blob:video/mp4"));
  },
);

test("branch changes cancel stale queued work and abort an old probe while the new stage remains playable", async () => {
  const requests = [],
    released = [],
    video = new FrameProbe();
  const loader = createStageLoader({
    acquire: async ({ file }) => {
      requests.push(file);
      return { url: file, release: () => released.push(file) };
    },
    makeVideo: () => video,
    makeImage,
  });
  try {
    const old = loader.stage({ next: ["abandoned.mp4", "never-start.webp"] });
    await tick();
    assert.deepEqual(requests, ["abandoned.mp4"]);
    const next = loader.stage({ current: ["branch.webp"] });
    assert.equal((await next.currentReady)[0].file, "branch.webp");
    assert.deepEqual(
      (await old.nextReady).map((row) => row.reason.name),
      ["AbortError", "AbortError"],
    );
    assert.deepEqual(requests, ["abandoned.mp4", "branch.webp"]);
    assert.deepEqual(released, ["abandoned.mp4"]);
    assert.equal(loader.get("abandoned.mp4"), undefined);
  } finally {
    loader.dispose();
  }
});

test("a failed next image recovers automatically without reloading a playable current image", async () => {
  const requests = [];
  const loader = createStageLoader({
    retryDelays: [],
    makeImage,
    fetcher: async (url) => {
      requests.push(url);
      return new Response("bytes", {
        status:
          url === "next.webp" &&
          requests.filter((value) => value === url).length === 1
            ? 503
            : 200,
      });
    },
  });
  try {
    const first = loader.stage({ current: ["now.webp"], next: ["next.webp"] });
    await first.currentReady;
    const current = loader.get("now.webp");
    assert.equal((await first.nextReady)[0].status, "fulfilled");
    assert.equal(loader.get("now.webp"), current);
    assert.deepEqual(requests, ["now.webp", "next.webp", "next.webp"]);
  } finally {
    loader.dispose();
  }
});

test("partial HTTP responses and truncated payloads cannot count as verified bytes", async () => {
  await assert.rejects(
    readMediaFile("clip.mp4", {
      fetcher: async () => new Response("12", { status: 206 }),
    }),
    { code: "MEDIA_HTTP_FAILED" },
  );
  await assert.rejects(
    readMediaFile("clip.mp4", {
      bytes: 4,
      fetcher: async () => new Response("12"),
    }),
    { code: "MEDIA_INTEGRITY_FAILED" },
  );
});
