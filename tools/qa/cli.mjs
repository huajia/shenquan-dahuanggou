import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readProject } from "../engine.mjs";
import { runQuality, projectPath } from "./run.mjs";
import {
  exportText,
  writeTextCatalog,
  planTextEdits,
  parseTsv,
} from "./text-catalog.mjs";
export async function qaCli(argv) {
  if (!argv.length || argv.includes("--help"))
    return {
      passed: true,
      usage: "node tools/qa/cli.mjs COMMAND --project PROJECT.json [OPTIONS]",
      commands: [
        "run",
        "text-export",
        "text-plan",
        "audio",
        "audio-loop",
        "media-audit",
      ],
      guide: "docs/toolbox.md",
    };
  const [command, ...args] = argv,
    options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (
      ![
        "--project",
        "--out",
        "--catalog",
        "--edited",
        "--plan",
        "--browser",
      ].includes(args[i]) ||
      options[args[i]] ||
      !args[i + 1] ||
      args[i + 1].startsWith("--")
    )
      throw Error("Invalid QA option");
    options[args[i]] = args[i + 1];
  }
  if (!options["--project"]) throw Error("--project workflow file is required");
  if (command === "run")
    return runQuality(options["--project"], {
      browserName: options["--browser"] ?? "chromium",
    });
  const { root, config } = readProject(options["--project"]),
    qa = config.qa?.config
      ? JSON.parse(fs.readFileSync(projectPath(root, config.qa.config), "utf8"))
      : {};
  const out = projectPath(
    root,
    options["--out"] ??
      (command === "text-export"
        ? "work/text-catalog"
        : command === "text-plan"
          ? "work/text-edit-plan.json"
          : "work/audio-cuts"),
  );
  const runtime = projectPath(root, config.runtime);
  if (out === runtime || out.startsWith(runtime + path.sep))
    throw Error("QA artifacts must stay outside upload runtime");
  if (command === "text-export") {
    const catalog = exportText(root, {
      sources: qa.textSources ?? ["src", "index.html"],
    });
    writeTextCatalog(catalog, out);
    return {
      passed: catalog.parseErrors.length === 0,
      entries: catalog.entries.length,
      parseErrors: catalog.parseErrors,
      out,
    };
  }
  if (command === "text-plan") {
    if (!options["--catalog"] || !options["--edited"])
      throw Error("text-plan requires --catalog and --edited");
    const catalog = JSON.parse(
        fs.readFileSync(projectPath(root, options["--catalog"]), "utf8"),
      ),
      file = projectPath(root, options["--edited"]),
      raw = fs.readFileSync(file, "utf8"),
      edits = file.endsWith(".tsv") ? parseTsv(raw) : JSON.parse(raw).entries;
    const plan = planTextEdits(root, catalog, edits);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(plan, null, 2) + "\n");
    return {
      passed: plan.passed,
      edits: plan.edits.length,
      findings: plan.findings,
      applied: false,
      out,
    };
  }
  if (command === "media-audit") {
    const { auditMedia } = await import("./media-audit.mjs");
    return auditMedia(runtime, path.join(out, "media-encoding.json"));
  }
  if (command === "audio" || command === "audio-loop") {
    if (!options["--plan"]) throw Error(command + " requires --plan");
    const plan = projectPath(root, options["--plan"]),
      python = process.env.QA_PYTHON ?? "python",
      script = fileURLToPath(
        new URL(
          command === "audio" ? "./audio-cuts.py" : "./audio-loop.py",
          import.meta.url,
        ),
      ),
      temp = projectPath(root, "work/.tmp");
    fs.mkdirSync(temp, { recursive: true });
    const result = spawnSync(
      python,
      [
        "-X",
        "utf8",
        script,
        "--project",
        root,
        "--plan",
        path.relative(root, plan),
        "--out",
        path.relative(root, out),
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp },
        timeout: 300000,
        maxBuffer: 1024 * 1024,
      },
    );
    if (result.error || result.status !== 0)
      throw Error(result.error?.message ?? result.stderr);
    return JSON.parse(result.stdout.trim());
  }
  throw Error(
    "Commands: run, text-export, text-plan, audio, audio-loop, media-audit",
  );
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  qaCli(process.argv.slice(2))
    .then((r) => {
      console.log(JSON.stringify(r, null, 2));
      if (!r.passed) process.exitCode = 1;
    })
    .catch((e) => {
      console.error(e.stack);
      process.exitCode = 1;
    });
