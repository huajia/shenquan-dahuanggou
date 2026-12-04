import test from "node:test";
import assert from "node:assert/strict";
import { runEngine, readProject } from "../tools/engine.mjs";
test("island workflow has explicit browser policy and dry-run never executes adapters", async () => {
  const file = "examples/island/project.json",
    rows = [];
  await runEngine(["doctor", "--project", file], {
    print: (r) => rows.push(r),
  });
  const report = rows.at(-1);
  assert.equal(report.ready, true);
  assert.equal(report.policy.maxFiles, 65535);
  assert.equal(readProject(file).config.target, "browser");
  const plan = [];
  await runEngine(["verify", "--project", file, "--dry-run"], {
    print: (r) => plan.push(r),
    spawn: () => {
      throw Error("dry run executed");
    },
  });
  assert.equal(plan.at(-1).createsZip, false);
  assert.equal(plan.at(-1).commands[0].args[0], "--test");
  await assert.rejects(
    runEngine(["release", "--project", file, "--dry-run"]),
    /大版本/,
  );
});
