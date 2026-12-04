import test from "node:test";
import assert from "node:assert/strict";
import { findUnsupportedWorkers } from "../tools/dynamic-execution-check.mjs";
import { CooperativeTask } from "../src/cooperative-task.mjs";
import fs from "node:fs";
test("native workers, service registration, aliases and unreachable creation are rejected", () => {
  for (const code of [
    'new Worker("task.js")',
    'if(false)new SharedWorker("x")',
    'const C=globalThis["Wor"+"ker"];new C("x")',
    'const {Worker:C}=window;new C("x")',
    'navigator.serviceWorker.register("sw.js")',
    'const sw=navigator.serviceWorker;sw.register("x")',
    'Reflect.construct(Worker,["x"])',
  ])
    assert.ok(findUnsupportedWorkers(code).length, code);
  assert.equal(
    findUnsupportedWorkers('<script>new Worker("x")</script>', {
      file: "index.html",
    }).length,
    1,
  );
  for (const code of [
    'const label="Fake Worker";new MessageChannel();',
    "function f(Worker){return new Worker()}",
    '// new Worker("x")\nconst text="new Worker()"',
  ])
    assert.deepEqual(findUnsupportedWorkers(code), []);
});
test("page-local tasks start directly, clone queued data and stop scheduled work", async () => {
  let cleaned = 0;
  const modes = [];
  const task = new CooperativeTask(
    async () =>
      ({ setMessageHandler, postMessage, setTimeout }) => {
        setMessageHandler(({ data }) => {
          postMessage({ answer: data.value * 2 });
        });
        setTimeout(() => {
          throw Error("Must be cancelled");
        }, 200);
        return () => cleaned++;
      },
    { changed: (mode) => modes.push(mode) },
  );
  try {
    const message = new Promise(
      (resolve) => (task.onmessage = (e) => resolve(e.data)),
    );
    task.postMessage({ value: 21 });
    await task.ready;
    assert.deepEqual(await message, { answer: 42 });
    assert.equal(task.mode, "main");
  } finally {
    task.terminate();
  }
  assert.equal(cleaned, 1);
  assert.deepEqual(modes, ["main", "stopped"]);
  const source = fs.readFileSync(
    new URL("../src/cooperative-task.mjs", import.meta.url),
    "utf8",
  );
  assert.deepEqual(findUnsupportedWorkers(source), []);
});
test("termination during controller loading prevents late installation", async () => {
  let finish,
    installed = 0;
  const task = new CooperativeTask(
    () => new Promise((resolve) => (finish = resolve)),
  );
  await new Promise((resolve) => setImmediate(resolve));
  task.terminate();
  finish(() => {
    installed++;
  });
  await task.ready;
  assert.equal(installed, 0);
});
