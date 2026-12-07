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
test("AES text packets authenticate, preserve Unicode and cannot be replaced by plain Base64", () => {
  const texts = [
      "只花了几元钱。",
      "他说：几块钱也要记着。",
      "金额 $12，￥5",
      "\ud800\u0000🙂𠮷",
    ],
    sealed = sealTextTable(texts),
    other = sealTextTable(texts);
  assert.notEqual(sealed.packet, other.packet);
  assert.ok(texts.slice(0, 3).every((text) => !sealed.packet.includes(text)));
  assert.deepEqual(readTextPacket(sealed.packet).table, texts);
  assert.deepEqual(openTextTable(sealed.packet, decrypt), texts);
  for (const bad of [
    sealed.packet.slice(0, -2),
    sealed.packet.slice(0, -1) + (sealed.packet.endsWith("0") ? "1" : "0"),
    "ITXT1:" + Buffer.from(JSON.stringify(texts)).toString("base64"),
  ]) {
    assert.throws(() => readTextPacket(bad));
    assert.throws(() => openTextTable(bad, decrypt));
  }
});
test("automatic text build retains evaluation order, tagged templates, keys and synchronous startup", async () => {
  const f = fixture();
  try {
    fs.writeFileSync(
      path.join(f.root, "entry.mjs"),
      'let n=0;function tag(s,x){return [s[0],s.raw[0],x]};globalThis.result={text:"只花了几元钱。",same:"只花了几元钱。",value:`他说${++n}，几块钱。`,tag:tag`原话\\n${++n}`,"中文键":"原样",n};',
    );
    for (const mode of ["project", "size"]) {
      const packed = await compactRuntime({
        root: f.root,
        entryPoint: "entry.mjs",
        esbuild,
        terser,
        targets: ["chrome110", "safari15.4"],
        profile: { mode, id: "protected", textProtection: true },
      });
      assert.ok(!packed.code.includes("只花了几元钱"));
      assert.ok(packed.code.includes("中文键"));
      assert.equal(packed.report.textProtection.additionalRequests, 0);
      assert.equal(packed.report.variant.reproducible, false);
      const context = {};
      vm.runInNewContext(packed.code, context);
      assert.equal(context.result.text, "只花了几元钱。");
      assert.equal(context.result.same, context.result.text);
      assert.equal(context.result.value, "他说1，几块钱。");
      assert.deepEqual(Array.from(context.result.tag), [
        "原话\n",
        "原话\\n",
        2,
      ]);
      assert.equal(context.result.n, 2);
      assert.equal(context.result.中文键, "原样");
      assert.deepEqual(findDynamicExecution(packed.code), []);
      assert.equal(
        inspectProtectedText(packed.code).packets[0].entries,
        packed.report.textProtection.entries,
      );
      fs.writeFileSync(path.join(f.root, "app.js"), packed.code);
      fs.writeFileSync(
        path.join(f.root, "index.html"),
        '<script src="app.js"></script>',
      );
      assert.equal(
        auditRelease(f.root).issues.filter((x) => x.file === "app.js").length,
        0,
      );
    }
    fs.writeFileSync(
      path.join(f.root, "entry.mjs"),
      'globalThis.x="这段游戏";',
    );
    await assert.rejects(
      compactRuntime({
        root: f.root,
        entryPoint: "entry.mjs",
        esbuild,
        terser,
        targets: ["chrome110"],
        profile: { textProtection: true, target: "iqiyi" },
      }),
      /original review failed/,
    );
    fs.writeFileSync(
      path.join(f.root, "entry.mjs"),
      'setTimeout("中文代码",1)',
    );
    await assert.rejects(
      compactRuntime({
        root: f.root,
        entryPoint: "entry.mjs",
        esbuild,
        terser,
        targets: ["chrome110"],
      }),
      /Dynamic JavaScript execution/,
    );
  } finally {
    f.close();
  }
});
test("encrypted sound preparation retries, deduplicates decoding, caches and cancels without late playback", async () => {
  const sealed = sealAudio(wave(), "wav", { probe: false }),
    descriptor = createProtectedAudio({ url: "./audio/one.json" }, decrypt, {
      format: "wav",
      bytes: sealed.bytes,
    });
  let reads = 0,
    decodes = 0;
  const context = {
    state: "running",
    decodeAudioData: async (bytes) => {
      decodes++;
      assert.equal(sha(Buffer.from(bytes)), sealed.sha256);
      return { duration: 0.05 };
    },
    close: async () => {},
  };
  const audio = new SampleAudio({
    files: { voice: descriptor },
    initialNames: ["voice"],
    contextFactory: () => context,
    fetcher: async () => {
      reads++;
      if (reads === 1) throw Error("temporary");
      return {
        ok: true,
        json: async () => ({ format: "IAUD1", packet: sealed.packet }),
      };
    },
  });
  assert.equal(audio.play("voice"), false);
  assert.deepEqual(await Promise.all([audio.prepare(), audio.prepare()]), [
    true,
    true,
  ]);
  assert.equal(reads, 2);
  assert.equal(decodes, 1);
  assert.equal(await audio.prepare(), true);
  assert.equal(reads, 2);
  assert.equal(audio.snapshot().formats.voice, "PCM");
  audio.dispose();
  let release;
  const stopped = new SampleAudio({
    files: { voice: descriptor },
    contextFactory: () => context,
    fetcher: () =>
      new Promise((resolve) => {
        release = () =>
          resolve({
            ok: true,
            json: async () => ({ format: "IAUD1", packet: sealed.packet }),
          });
      }),
  });
  const pending = stopped.prepare();
  await Promise.resolve();
  stopped.dispose();
  release();
  assert.equal(await pending, false);
  assert.equal(stopped.buffers.size, 0);
  assert.equal(decodes, 1);
});
