import test from "node:test";
import assert from "node:assert/strict";
import { IslandMusic } from "../examples/island/src/habitat/music.mjs";
test("music waits for interaction, preserves mute preference across visibility/pause and releases playback", async () => {
  const calls = [],
    media = {
      paused: true,
      play: async () => {
        media.paused = false;
        calls.push("play");
      },
      pause: () => {
        media.paused = true;
        calls.push("pause");
      },
      removeAttribute: () => {},
      load: () => {},
    };
  const node = { connect() {}, disconnect() {}, gain: { value: 0 } },
    context = {
      destination: {},
      createMediaElementSource: () => node,
      createGain: () => node,
      resume: async () => calls.push("resume"),
      suspend: async () => calls.push("suspend"),
      close: async () => calls.push("close"),
    };
  const music = new IslandMusic({
    createAudio: () => media,
    createContext: () => context,
  });
  assert.deepEqual(calls, []);
  await music.activate();
  assert.equal(music.state(), "playing");
  assert.equal(media.loop, true);
  music.setSuspended(true);
  assert.equal(music.state(), "paused");
  assert.equal(music.enabled, true);
  music.setEnabled(false);
  music.setSuspended(false);
  assert.equal(music.state(), "muted");
  music.setEnabled(true);
  await music.pending;
  assert.equal(music.state(), "playing");
  music.dispose();
  assert.equal(media.paused, true);
  assert.ok(calls.includes("close"));
});
