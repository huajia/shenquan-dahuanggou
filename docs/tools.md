# 工具与适配器

## 资源与插件

```js
import { ResourcePool, SceneScope, PluginRegistry } from "../src/index.mjs";
const pool = new ResourcePool({
  load: (url, { signal }) =>
    fetch(url, { signal }).then((r) => {
      if (!r.ok) throw Error("Resource request failed");
      return r.blob();
    }),
  destroy: () => {}, // GPU/音频资源需要提供实际销毁函数。
});
const scope = new SceneScope();
const lease = pool.acquire("/assets/animal.webp");
scope.own(lease.release);
const blob = await lease.ready;
// 使用完或切场景：scope.dispose()。
```

插件的 `install(context, scope)` 取得宿主上下文，用 `scope.own(fn)` 登记清理；`register(registry)` 通过 `provide(id, capability, value)` 注册能力。不要在插件里另开 RAF。主模块提供 TypeScript 声明，其他算法模块仍以源码导出和 JSDoc 为准。

## Pixi 静态实现

使用 npm 安装的 PixiJS 8.23.0。构建时引入 `tools/pixi-static-build.mjs` 的 `pixiStaticPlugin({packageRoot})`，项目入口先引入 `pixi.js/unsafe-eval`。这个名称来自上游目录，内部提供不生成动态函数的解释实现。适配器验证版本，并要求上游初始化真实参与构建。

```js
import "pixi.js/unsafe-eval";
import { WebGLRenderer, Container } from "pixi.js";
import {
  FrameHost,
  PluginRegistry,
  pixiRendererPlugin,
} from "../src/index.mjs";
const renderer = new WebGLRenderer();
await renderer.init({ width: 390, height: 844 });
const stage = new Container();
const plugins = new PluginRegistry();
plugins.install(pixiRendererPlugin({ renderer, stage, ownsRenderer: true }));
const host = new FrameHost({ draw: () => plugins.get("renderer").draw() });
host.start();
// 销毁时先 host.dispose()，再 plugins.dispose()。
```

示例小岛使用 Little City/Three；不会为了演示插件而叠加第二个 Pixi 画布。Pixi 构建测试可单独运行 `node --test tests/pixi-static.test.mjs`。

## 字体子集与缺字

先 `python -m pip install -r tools/font-requirements.txt`。保存计划 JSON，再运行 `python tools/subset-fonts.py PLAN.json NEW_OUTPUT_DIRECTORY`。

```json
{
  "root": ".",
  "textFiles": ["dialogue.txt"],
  "fonts": [
    {
      "source": "fonts/source.ttf",
      "license": "fonts/OFL.txt",
      "output": "dialogue.woff2",
      "family": "My Project Dialogue"
    }
  ]
}
```

输入和输出须在计划所属项目内，输出目录必须是新目录。工具检查整个候补字体链是否覆盖文字，缺字时停止；保存 WOFF2、原字体哈希、覆盖报告和许可证原文。字体没有自带授予权利；family 改名需遵守字体许可。文本新增后重新裁剪，玩家任意输入的名字不能只靠固定台词子集保证覆盖。

## 开发与发布检查

`npm run doctor` 显示 Node 版本、实际解释器、依赖状态和示例路径。最低 Node 22.12，验证范围见更新记录。`npm test` 运行核心和小岛模型测试；`npm run build` 产出 dist/island。

`npm run source:check` 检查凭据与私有文件；`npm run docs:check` 严格检查文档索引。日常运行不因索引过期停止，改文档后用 `npm run docs:index` 更新。依赖通过 package-lock 固定，升级后回归并更新锁，不跳过失败检查。

## 页面内协作任务与平台限制

目标平台没有 Worker，平台代码直接使用 `src/cooperative-task.mjs` 的 CooperativeTask，不探测、不等待、不切换到原生线程。它来自小岛的页面内执行路径，通过 MessageChannel 排队；控制器按预算分段，并通过传入的 setTimeout 让出主线程。它不是多线程，不能把计算搬到后台 CPU。

```js
import { CooperativeTask } from "../src/index.mjs";
const task = new CooperativeTask(() =>
  import("./controller.mjs").then((m) => m.start),
);
task.onmessage = ({ data }) => console.log(data);
task.postMessage({ type: "prepare" });
// 离开场景：task.terminate()。
```

控制器提供 `start({setMessageHandler,postMessage,setTimeout,clearTimeout,cooperative})`，登记处理器并可返回清理函数。输入与输出遵守结构化克隆；调用方仍需控制任务预算与消息量。

构建完成后运行 `npm run platform:check`：最终 JS、HTML/SVG/XML 内的 Worker / SharedWorker 创建和 Service Worker 注册都会报“目标平台不支持 Worker”，动态函数也会报错；包括可静态追踪的别名和未执行分支。页面内协作任务、普通回调、注释与字符串不会因出现 Worker 字样而误报。


完整开发流程与新增工具见[开发工具箱](toolbox.md)，包括路径工坊、QA、文案、音频裁切/循环及 ZIP 强压缩。全部运行时模块见[能力地图](capabilities.md)。
