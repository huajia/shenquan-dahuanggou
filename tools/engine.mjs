#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { auditRelease, policyFor } from "./release-audit.mjs";
import { requireReleaseMilestone } from "./release-milestone.mjs";
import { protectFile } from "./secure-archive.mjs";
import { checkDocsIndex } from "./docs-index.mjs";
import { checkDependencies } from "./check-dependencies.mjs";
const own = path.dirname(fileURLToPath(import.meta.url)),
  require = createRequire(import.meta.url);
export const modes = Object.freeze({
  doctor: "只读检查配置、目录和依赖",
  preview: "替换当前预览，构建时审计，不生成ZIP",
  view: "打开可操作的本机设备与容器预览，不构建或导包",
  verify: "运行项目测试，再审计当前产物，不生成ZIP",
  qa: "自动通关、界面、资源与性能验收，不生成上传包",
  audit: "只审计当前产物，不生成ZIP",
  release: "校验真实大版本记录后构建、审计、打包",
  archive: "加密已有交付文件，不生成上传ZIP",
  restore: "解密归档到新文件，不覆盖原件",
});
const onD = (absolute) => {
  const drive = process.env.ENGINE_PROJECT_DRIVE;
  if (
    drive &&
    process.platform === "win32" &&
    !absolute.toLowerCase().startsWith(drive.toLowerCase())
  )
    throw Error("Project must be on configured drive " + drive);
  return absolute;
};
function within(root, relative) {
  if (typeof relative !== "string" || !relative)
    throw Error("A project-relative path is required");
  const target = path.resolve(root, relative);
  if (target === root || !target.startsWith(root + path.sep))
    throw Error("Path escapes project: " + relative);
  if (fs.existsSync(target)) {
    const real = fs.realpathSync(target);
    if (real !== target && !real.startsWith(root + path.sep))
      throw Error("Linked path escapes project: " + relative);
  }
  return onD(target);
}
export function readProject(file) {
  const configPath = onD(fs.realpathSync(path.resolve(file))),
    config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  if (config.schemaVersion !== 1 || !config.root)
    throw Error("Expected schemaVersion:1 and root");
  const root = onD(
    fs.realpathSync(path.resolve(path.dirname(configPath), config.root)),
  );
  if (!fs.statSync(root).isDirectory())
    throw Error("Project root must be a directory");
  for (const key of ["runtime", "reports", "delivery", "versionFile"])
    within(root, config[key]);
  for (const key of ["build", "pack"]) {
    if (
      !Array.isArray(config[key]?.args) ||
      !fs.existsSync(within(root, config[key]?.script))
    )
      throw Error("Invalid " + key + " adapter");
  }
  if (!Array.isArray(config.testArgs) || config.testArgs[0] !== "--test")
    throw Error("testArgs must start with --test");
  if (
    config.reports === config.runtime ||
    within(root, config.reports).startsWith(
      within(root, config.runtime) + path.sep,
    ) ||
    within(root, config.delivery).startsWith(
      within(root, config.runtime) + path.sep,
    )
  )
    throw Error("Reports and delivery must be outside runtime");
  policyFor(config.target ?? "browser");
  return { configPath, config, root };
}
function dependencies(root) {
  return Object.fromEntries(
    ["esbuild", "terser"].map((name) => {
      const env = process.env["ENGINE_" + name.toUpperCase() + "_MODULE"];
      try {
        return [
          name,
          env
            ? require.resolve(env)
            : require.resolve(name, {
                paths: [
                  root,
                  path.resolve(own, ".."),
                  path.resolve(own, "../work/build-deps"),
                ],
              }),
        ];
      } catch {
        return [name, null];
      }
    }),
  );
}
function substitute(args, deps) {
  return args.map((arg) => {
    if (typeof arg !== "string")
      throw Error("Adapter arguments must be strings");
    return arg.replace(/\{(esbuild|terser)\}/g, (_, name) => {
      if (!deps[name])
        throw Error(
          "Missing " +
            name +
            "; install project devDependencies or set ENGINE_" +
            name.toUpperCase() +
            "_MODULE",
        );
      return deps[name];
    });
  });
}
export async function runEngine(
  argv,
  {
    print = (value) => console.log(JSON.stringify(value, null, 2)),
    spawn = spawnSync,
  } = {},
) {
  const [mode = "help", ...args] = argv;
  if (mode === "help" || mode === "--help") {
    print({
      usage:
        "node tools/engine.mjs MODE --project examples/island/project.json [--dry-run] [--milestone FILE]",
      modes,
    });
    return;
  }
  if (!Object.hasOwn(modes, mode)) throw Error("Unknown mode: " + mode);
  let documentation = null;
  if (
    ["doctor", "preview", "verify", "qa", "audit", "release"].includes(mode)
  ) {
    documentation = checkDocsIndex();
    if (!documentation.passed) {
      if (mode === "release")
        throw Error(
          "Document index needs updating. Run node tools/docs-index.mjs --write\n" +
            documentation.issues.join("\n"),
        );
      print({
        warning: "DOCUMENT_INDEX_STALE",
        repair: "node tools/docs-index.mjs --write",
        issues: documentation.issues,
      });
    }
  }
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (
      ![
        "--project",
        "--dry-run",
        "--milestone",
        "--input",
        "--output",
      ].includes(key) ||
      options[key] !== undefined
    )
      throw Error("Invalid or duplicate option: " + key);
    if (key === "--dry-run") options[key] = true;
    else {
      if (!args[i + 1] || args[i + 1].startsWith("--"))
        throw Error("Missing value for " + key);
      options[key] = args[++i];
    }
  }
  if (["archive", "restore"].includes(mode)) {
    if (!options["--input"] || !options["--output"])
      throw Error("Archive modes need --input and --output");
    const input = onD(fs.realpathSync(path.resolve(options["--input"]))),
      output = onD(path.resolve(options["--output"]));
    if (!options["--dry-run"])
      print(
        await protectFile({
          mode: mode === "archive" ? "encrypt" : "decrypt",
          input,
          output,
        }),
      );
    else
      print({
        mode,
        input,
        output,
        uploadable: false,
        passwordSource: "ENGINE_ARCHIVE_PASSWORD (value not read or printed)",
      });
    return;
  }
  if (!options["--project"])
    throw Error(
      "--project is required; no default project is silently selected",
    );
  const { config, root } = readProject(options["--project"]),
    deps = dependencies(root),
    packagePolicy = policyFor(config.target ?? "browser"),
    version = JSON.parse(
      fs.readFileSync(within(root, config.versionFile), "utf8"),
    ).version;
  if (mode === "view") {
    const { createPreviewServer } = await import("./preview.mjs");
    const preview = createPreviewServer({
      projects: [path.resolve(options["--project"])],
    });
    if (options["--dry-run"]) {
      print({
        mode,
        root,
        runtime: within(root, config.runtime),
        port: 4178,
        createsZip: false,
        writesRuntime: false,
      });
      return;
    }
    print({
      mode,
      url: await preview.start(),
      apps: preview.entries.map((entry) => entry.title),
      createsZip: false,
    });
    return;
  }
  const commands = [];
  if (mode === "release") {
    const milestone = requireReleaseMilestone([
      "--milestone",
      options["--milestone"] || "",
    ]);
    if (milestone.record.version !== version)
      throw Error("Milestone version must match project");
  }
  if (["preview", "release"].includes(mode))
    commands.push({
      args: [
        within(root, config.build.script),
        ...substitute(config.build.args, deps),
      ],
    });
  if (mode === "verify") commands.push({ args: config.testArgs });
  if (mode === "qa") {
    if (!config.qa?.config) throw Error("Declare qa.config before running QA");
    within(root, config.qa.config);
    commands.push({
      args: [
        path.join(own, "qa/cli.mjs"),
        "run",
        "--project",
        path.resolve(options["--project"]),
      ],
    });
  }
  if (mode === "release")
    commands.push({
      args: [
        within(root, config.pack.script),
        ...config.pack.args,
        "--milestone",
        path.resolve(options["--milestone"]),
      ],
    });
  const dependencyCheck = checkDependencies({
    root: path.resolve(own, ".."),
    groups: mode === "qa" ? ["build", "qa"] : ["build"],
  });
  if (mode !== "doctor" && !options["--dry-run"] && !dependencyCheck.passed)
    throw Error(
      "Dependency check failed: " + JSON.stringify(dependencyCheck.issues),
    );
  if (mode === "doctor") {
    print({
      mode,
      root,
      version,
      runtime: within(root, config.runtime),
      node: { version: process.versions.node, executable: process.execPath },
      documentation,
      dependencies: deps,
      dependencyCheck,
      ready: !!deps.esbuild && !!deps.terser && dependencyCheck.passed,
      policy: {
        entry: packagePolicy.official.entry,
        maxBytes: packagePolicy.official.maxBytes,
        maxFiles: packagePolicy.official.maxFiles,
        extensions: packagePolicy.official.allowedExtensions,
      },
      modes,
    });
    return;
  }
  if (options["--dry-run"]) {
    print({
      mode,
      root,
      commands: commands.map((c) => ({
        executable: process.execPath,
        args: c.args,
      })),
      audit: mode !== "qa",
      createsZip: mode === "release",
    });
    return;
  }
  const temp = within(root, "work/.tmp");
  fs.mkdirSync(temp, { recursive: true });
  const audit = () => {
    if (config.target === "iqiyi" && config.officialAudit) {
      const policyFile = path.join(
          within(root, config.reports),
          "engine-official-policy-current.json",
        ),
        policy = spawn(
          process.execPath,
          [
            path.join(own, "official-policy-audit.mjs"),
            within(root, config.officialAudit),
            policyFile,
          ],
          {
            cwd: root,
            stdio: "inherit",
            shell: false,
            env: { ...process.env, TMP: temp, TEMP: temp, TMPDIR: temp },
          },
        );
      if (policy.error || policy.status !== 0)
        throw Error("Platform source audit failed: " + policyFile);
    }
    const report = auditRelease(within(root, config.runtime), {
        policy: packagePolicy,
      }),
      file = path.join(
        within(root, config.reports),
        "engine-audit-current.json",
      );
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
    if (!report.passed) throw Error("Audit failed: " + file);
    print({
      mode: "audit",
      passed: true,
      fileCount: report.fileCount,
      zipBytes: report.zipBytes,
      unpackedBytes: report.unpackedBytes,
      platformCapabilities: report.platformCapabilities,
      warnings: report.warnings,
      report: file,
    });
  };
  for (let i = 0; i < commands.length; i++) {
    if (mode === "release" && i === 1) audit();
    const result = spawn(process.execPath, commands[i].args, {
      cwd: root,
      stdio: "inherit",
      shell: false,
      env: { ...process.env, TMP: temp, TEMP: temp, TMPDIR: temp },
    });
    if (result.error || result.status !== 0)
      throw Error(
        "Adapter failed: " + (result.error?.message ?? result.status),
      );
  }
  if (["preview", "verify", "audit"].includes(mode)) audit();
  print({ mode, completed: true, createsZip: mode === "release" });
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  runEngine(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
