import fs from "node:fs";
import path from "node:path";
export function milestoneArgs() {
  const dir = fs.mkdtempSync(
      path.join(path.resolve("work"), "milestone-fixture-"),
    ),
    file = path.join(dir, "release.json");
  fs.writeFileSync(
    file,
    JSON.stringify({
      kind: "prelaunch-major",
      status: "ready",
      milestone: "打包器隔离夹具",
      version: "1.0.0",
      summary: "工具测试",
      verification: ["最小运行文件与拒绝路径检查"],
    }),
  );
  return ["--milestone", file];
}
