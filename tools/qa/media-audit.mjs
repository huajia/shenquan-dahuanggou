import path from "node:path";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
export function auditMedia(runtime, out) {
  const temp = path.join(path.dirname(out), ".tmp");
  fs.mkdirSync(temp, { recursive: true });
  const p = spawnSync(
    process.env.QA_PYTHON ?? "python",
    [
      "-X",
      "utf8",
      fileURLToPath(new URL("./media-audit.py", import.meta.url)),
      "--runtime",
      runtime,
      "--out",
      out,
    ],
    {
      encoding: "utf8",
      timeout: 300000,
      maxBuffer: 2 * 1024 * 1024,
      env: {
        ...process.env,
        TEMP: temp,
        TMP: temp,
        TMPDIR: temp,
        PYTHONDONTWRITEBYTECODE: "1",
      },
    },
  );
  if (p.error || ![0, 1].includes(p.status) || !fs.existsSync(out))
    throw Error(
      "Media decoder could not complete: " + (p.error?.message ?? p.stderr),
    );
  const report = JSON.parse(fs.readFileSync(out, "utf8"));
  if (path.resolve(report.root) !== path.resolve(runtime))
    throw Error("Media report root mismatch");
  return report;
}
