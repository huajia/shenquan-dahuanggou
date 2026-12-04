import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { milestoneArgs } from "./milestone-fixture.mjs";
test("real pack command creates a byte-exact standard ZIP including licenses", () => {
  const root = fs.mkdtempSync(path.resolve("work/pack-roundtrip-"));
  try {
    const runtime = path.join(root, "runtime");
    fs.mkdirSync(runtime);
    fs.mkdirSync(path.join(runtime, "v"));
    fs.writeFileSync(
      path.join(runtime, "index.html"),
      "<!doctype html><html>游戏 example</html>",
    );
    fs.writeFileSync(
      path.join(runtime, "data.json"),
      JSON.stringify(Array(200).fill({ hello: "world" })),
    );
    fs.writeFileSync(
      path.join(runtime, "v", "LICENSE.txt"),
      "Example copyright",
    );
    const output = path.join(root, "example.zip"),
      run = spawnSync(
        process.execPath,
        [
          "tools/pack.mjs",
          runtime,
          output,
          "--profile",
          "browser",
          ...milestoneArgs(),
        ],
        { encoding: "utf8", windowsHide: true },
      );
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const inspect = spawnSync(
      process.env.QA_PYTHON ?? "python",
      [
        "-c",
        'import pathlib,sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; assert "v/LICENSE.txt" in z.namelist(); assert all(z.read(n)==(pathlib.Path(sys.argv[2])/n).read_bytes() for n in z.namelist())',
        output,
        runtime,
      ],
      { encoding: "utf8" },
    );
    assert.equal(inspect.status, 0, inspect.stderr);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
