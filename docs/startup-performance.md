# 启动诊断与按需准备

## 公共引擎更新

这次更新涉及公共运行时和开发工具。已有作品需要重新构建才能使用改动；初始画质与功能分片由作品显式选择。

- `render-surface` 和 `depth-stage` 复用 `resizeCanvasBuffer`：缓冲区尺寸相同时保留像素和上下文状态，单轴变化只设置该轴。逻辑尺寸与输入映射照常更新。
- `AdaptiveQuality` 新增 `initialLevel`，允许重场景从已验证的低档或中档起步。默认保持最高档，持续观察、冷却、自动恢复和手动选择仍然有效。
- `runCooperativeSteps` 把生成器步骤放到不同的主线程任务中。隐藏时停止准备，取消时清理迭代器；不会新增动画循环。
- `createRasterImage` 异步创建位图快照，准备期间保留原 Canvas，失败或不支持时继续使用原画布。没有 PNG 编码或 Base64 拷贝；释放时关闭位图，迟到结果也会关闭。
- `MeadowField` 已接入分批姿态准备和位图快照。缓存未完整时继续正常绘制，布局变化取消旧准备，姿态缓存最多保留六项，`dispose()` 清理准备和已持有资源。
- `createClassicModule` 与 `publishClassicModule` 支持独立经典脚本按需加载，不创建全局模块注册器，不使用动态代码执行。

```js
import { AdaptiveQuality, runCooperativeSteps } from "../src/index.mjs";

const quality = new AdaptiveQuality({ initialLevel: "balanced" });
await runCooperativeSteps(prepareBatches(), { signal, budgetMs: 4 });
```

时间预算在步骤之间检查，不能中断单个同步步骤。每步本身也必须足够短；`await Promise.resolve()` 不能代替向新的任务让出主线程。完成异步准备仍应检查所有者是否有效，并通过唯一的 `FrameHost` 请求重绘。

## 经典脚本按需加载

把低频编辑器等功能写成独立入口，再用既有 `compactRuntime` 构建为经典 IIFE 脚本。主入口保留静态首屏、核心操作与必要资源。

```js
// 主入口
import { createClassicModule } from "../src/index.mjs";
const editor = createClassicModule({ url: "./chunks/editor.js" });
const api = await editor.load({ signal: sceneSignal });
if (!sceneSignal.aborted) api.mount(editorHost);
// 所有者退出时 editor.dispose()；已安装实例另由场景 scope 释放。

// 独立入口，单独构建为 chunks/editor.js
import { publishClassicModule } from "../src/index.mjs";
publishClassicModule({ mount });
```

分片通过自己的 script 元素返回导出。重复请求共享准备结果，单个调用者取消不打断其他等待者；所有者卸载终止整个加载。超时、错误与迟到脚本不会被当成成功。分片加载默认自动恢复，离线或隐藏时等待，恢复后继续；可用 `autoRetry: false` 做诊断。

分片求值只应发布函数或数据，不能执行权限、广告、奖励、保存、挂载监听等副作用。超时后可能重新求取脚本，这些实际业务动作应在加载成功且调用仍有效后执行。需要独立样式时另行声明资源依赖。发布检查仍需覆盖所有分片和嵌套部署路径。

`ResourcePipeline` 默认自动恢复，与共用引擎保持一致。单轮失败释放并发槽位，后台退避后继续准备；隐藏或离线时等待恢复。`autoRetry: false` 只用于明确观察单轮失败的诊断。自动恢复仅适合可安全重复的资源准备。

## 开发侧启动采集

浏览器 QA 在导航前注入 `tools/qa/startup-probe.mjs`。每个 `browser.runs[].startup` 单列网页导航、FP/FCP、业务阶段、启动长任务及已完成资源。报告在玩法采样、布局与无障碍扫描之前冻结；启动失败仍尽量保留已观察到的数据。

```js
// 项目的浏览器 QA 适配器
export async function ready(page, { markStartup }) {
  await page.waitForFunction(() => window.projectDiagnostics?.().coreReady);
  await markStartup("core-ready");
  await page.waitForFunction(() => window.projectDiagnostics?.().playable);
  await markStartup("first-playable");
}
```

原来的 `ready(page)` 保持兼容。`entry-executed`、`core-ready` 和 `first-playable` 都须显式验证；`ready` 钩子返回不会自动当成首关可玩。标记记录的是观察时间，包含轮询与跨进程延迟。未标记阶段、不可用的绘制数据和未知宿主准备耗时保持 `null`，进入覆盖缺口。

FCP 不证明可交互；HTTP `decodedBodyBytes` 不是图片像素或 GPU 内存。长任务明细最多100条，截断后仍保留完整计数和累计时长。不把桌面结果当成手机、客户端、GPU 或耗电测试。

## 验证边界

普通测试覆盖尺寸去重、初始档位、真实任务让出、隐藏和取消、晚到位图关闭、分片共享请求及超时。浏览器可选测试覆盖透明像素、WebGL 恢复、八个姿态准备和释放、压缩分片暂时失败后的恢复、阻断入口后仍可阅读的静态内容，以及启动失败记录。

运行 `npm test`、`npm run build`、`npm run docs:check` 和 `npm run source:check`。浏览器检查先安装 Playwright Chromium，再执行 `npm run test:browser`。这些检查不依赖原始作品的私有素材、账号或本机工程路径。
