import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import {
  sealTextTable,
  readTextPacket,
  inspectProtectedText,
} from "../tools/protected-text.mjs";
import {
  sealAudio,
  readAudioPacket,
  inspectProtectedAudio,
} from "../tools/protected-audio.mjs";
import { openTextTable } from "../src/text-table.mjs";
import {
  createProtectedAudio,
  openAudioPacket,
} from "../src/protected-audio.mjs";
import { SampleAudio } from "../src/sample-audio.mjs";
import { compactRuntime } from "../tools/modern-build.mjs";
import { auditRelease } from "../tools/release-audit.mjs";
import { findDynamicExecution } from "../tools/dynamic-execution-check.mjs";
import { gcm } from "@noble/ciphers/aes.js";
const engine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
  work = path.join(engine, "work"),
  require = createRequire(import.meta.url);
const esbuild = require("esbuild"),
  terser = require("terser");
const decrypt = (key, nonce, data, aad) => gcm(key, nonce, aad).decrypt(data);
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
function fixture() {
  const root = fs.mkdtempSync(path.join(work, "protected-content-"));
  return {
    root,
    close() {
      assert.equal(path.dirname(fs.realpathSync(root)), fs.realpathSync(work));
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
function wave() {
  const bytes = Buffer.alloc(44 + 800);
  bytes.write("RIFF");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(16000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(800, 40);
  for (let i = 0; i < 400; i++)
    bytes.writeInt16LE(Math.sin(i * 0.35) * 6000, 44 + i * 2);
  return bytes;
}
test("audio encryption round-trips MP3 M4A WAV byte-for-byte, validates originals and rejects video", () => {
  const f = fixture();
  try {
    fs.writeFileSync(path.join(f.root, "tone.wav"), wave());
    for (const format of ["wav", "mp3", "m4a"]) {
      const file = path.join(f.root, "tone." + format);
      if (format !== "wav") {
        const made = spawnSync(
          process.env.FFMPEG ?? "ffmpeg",
          ["-v", "error", "-y", "-i", path.join(f.root, "tone.wav"), file],
          { windowsHide: true },
        );
        assert.equal(made.status, 0);
      }
      const bytes = fs.readFileSync(file),
        sealed = sealAudio(bytes, format),
        decoded = readAudioPacket(sealed.packet);
      assert.equal(decoded.sha256, sha(bytes));
      assert.deepEqual(
        Buffer.from(openAudioPacket(sealed.packet, decrypt)),
        bytes,
      );
      assert.throws(() => readAudioPacket(sealed.packet.slice(0, -4)));
      assert.throws(() => openAudioPacket(sealed.packet.slice(0, -4), decrypt));
      assert.equal(
        inspectProtectedAudio(JSON.stringify({ packet: sealed.packet }), {
          file: "audio.json",
        }).spans.length,
        1,
      );
    }
    assert.throws(() => sealAudio(wave(), "mp4"));
    assert.throws(() => sealAudio(Buffer.from("broken"), "m4a"));
  } finally {
    f.close();
  }
});
test("declared audio manifests emit authenticated data sidecars or inline code, audit tampering and leave source originals intact", async () => {
  const f = fixture();
  try {
    fs.writeFileSync(path.join(f.root, "tone.wav"), wave());
    fs.writeFileSync(
      path.join(f.root, "sounds.mjs"),
      'export const sounds={voice:"./tone.wav","./tone.wav":"static key retained"};',
    );
    fs.writeFileSync(
      path.join(f.root, "entry.mjs"),
      'import {sounds} from "./sounds.mjs";globalThis.sounds=sounds;globalThis.words="几块钱的原台词";',
    );
    for (const mode of ["external", "inline"]) {
      const packed = await compactRuntime({
        root: f.root,
        entryPoint: "entry.mjs",
        esbuild,
        terser,
        targets: ["chrome110", "safari15.4"],
        profile: {
          textProtection: true,
          audioProtection: { manifests: ["sounds.mjs"], mode },
        },
      });
      const context = { atob };
      vm.runInNewContext(packed.code, context);
      const descriptor = context.sounds.voice;
      assert.equal(descriptor.protectedAudio, true);
      assert.equal(context.sounds["./tone.wav"], "static key retained");
      assert.equal(packed.report.audioProtection.videoProtected, false);
      assert.ok(!packed.code.includes("几块钱的原台词"));
      const runtime = path.join(f.root, mode);
      fs.mkdirSync(runtime);
      fs.writeFileSync(path.join(runtime, "app.js"), packed.code);
      fs.writeFileSync(
        path.join(runtime, "index.html"),
        '<script src="app.js"></script>',
      );
      for (const file of packed.files) {
        const destination = path.join(runtime, file.path);
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.writeFileSync(destination, file.contents);
      }
      const bytes = await descriptor.loadBytes({
        fetcher: async () => ({
          ok: true,
          json: async () => JSON.parse(packed.files[0].contents),
        }),
      });
      assert.equal(sha(Buffer.from(bytes)), sha(wave()));
      const audited = auditRelease(runtime);
      assert.equal(audited.passed, true, JSON.stringify(audited.issues));
      assert.equal(audited.protectedAudioPackets.length, 1);
      assert.equal(audited.protectedTextPackets.length, 1);
      if (mode === "external") {
        const data = JSON.parse(packed.files[0].contents);
        for (const packet of [
          data.packet.slice(0, -4),
          "IAUD1:mp3::invalid",
          undefined,
        ]) {
          fs.writeFileSync(
            path.join(runtime, packed.files[0].path),
            JSON.stringify({ ...data, packet }),
          );
          assert.ok(
            auditRelease(runtime).issues.some(
              (x) => x.code === "PROTECTED_AUDIO_INVALID",
            ),
          );
        }
      }
    }
    assert.deepEqual(fs.readFileSync(path.join(f.root, "tone.wav")), wave());
    assert.ok(
      fs
        .readFileSync(path.join(f.root, "sounds.mjs"), "utf8")
        .includes("./tone.wav"),
    );
  } finally {
    f.close();
  }
});
