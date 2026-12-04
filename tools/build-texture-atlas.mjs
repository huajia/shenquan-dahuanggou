import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
// Optional build step, never imported by a player's runtime.
export function buildTextureAtlas({
  plan,
  output,
  python = process.env.QA_PYTHON ??
    (process.platform === "win32" ? "python" : "python3"),
} = {}) {
  const planFile = path.resolve(plan),
    root = fs.realpathSync(
      JSON.parse(fs.readFileSync(planFile, "utf8").replace(/^\uFEFF/, "")).root,
    ),
    out = path.resolve(output);
  if (!out.startsWith(root + path.sep) || fs.existsSync(out))
    throw Error("Atlas output must be a new project directory");
  const temp = path.join(root, "work/.atlas-tmp");
  for (const target of [path.dirname(out), temp]) {
    let ancestor = target;
    while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
    const real = fs.realpathSync(ancestor);
    if (real !== root && !real.startsWith(root + path.sep))
      throw Error("Linked atlas path escapes project");
  }
  fs.mkdirSync(temp, { recursive: true });
  const run = spawnSync(
    python,
    [
      "-X",
      "utf8",
      fileURLToPath(new URL("./texture-atlas.py", import.meta.url)),
      planFile,
      out,
    ],
    {
      encoding: "utf8",
      timeout: 120000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONDONTWRITEBYTECODE: "1",
        TEMP: temp,
        TMP: temp,
        TMPDIR: temp,
      },
    },
  );
  if (run.error || run.status !== 0)
    throw Error(
      "Atlas build failed: " + (run.error?.message ?? run.stderr ?? run.stdout),
    );
  return JSON.parse(run.stdout);
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  console.log(
    JSON.stringify(
      buildTextureAtlas({ plan: process.argv[2], output: process.argv[3] }),
      null,
      2,
    ),
  );
