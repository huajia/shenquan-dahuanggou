import test from "node:test";
import assert from "node:assert/strict";
import { AssetLoader } from "../src/asset-loader.mjs";

test("image retries across page loads and a manual retry get distinct URLs while preserving query and fragment", async () => {
  const urls = [];
  const imageFactory = () => ({
    set src(url) {
      urls.push(url);
      queueMicrotask(() => this.onerror());
    },
  });
  const launch = () =>
    new AssetLoader({ imageFactory, maxAttempts: 2, backoffMs: [0] });
  const first = launch(),
    second = launch(),
    url = "a.webp?size=1#layer";
  try {
    await assert.rejects(first.loadImage(url));
    await assert.rejects(first.loadImage(url));
    await assert.rejects(second.loadImage(url));
    assert.equal(urls[0], url);
    assert.equal(urls[4], url);
    const retries = [urls[1], urls[2], urls[3], urls[5]];
    assert.equal(new Set(retries).size, retries.length);
    assert.ok(
      retries.every((value) =>
        /^a\.webp\?size=1&assetRetry=[\w-]+#layer$/.test(value),
      ),
    );
  } finally {
    first.dispose();
    second.dispose();
  }
});
