import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { strongZipCache } from "./zip-entry.mjs";
export function prepareStrongZip(root, files, report) {
  const request = report + ".request.json";
  fs.mkdirSync(path.dirname(report), { recursive: true });
  fs.writeFileSync(
    request,
    JSON.stringify({ root, files, cache: strongZipCache, report }),
  );
  const p = spawnSync(
    process.env.QA_PYTHON ?? "python",
    [
      "-X",
      "utf8",
      fileURLToPath(new URL("./prepare-strong-zip.py", import.meta.url)),
      request,
    ],
    {
      encoding: "utf8",
      timeout: 900000,
      maxBuffer: 1024 * 1024,
      env: {
        ...process.env,
        PYTHONDONTWRITEBYTECODE: "1",
        TEMP: path.dirname(report),
        TMP: path.dirname(report),
      },
    },
  );
  if (p.error || p.status !== 0)
    throw Error(
      "Strong ZIP compression failed: " + (p.error?.message ?? p.stderr),
    );
  const result = JSON.parse(fs.readFileSync(report, "utf8"));
  if (!result.contentUnchanged || result.files.length !== files.length)
    throw Error("Incomplete strong compression report");
  return result;
}
