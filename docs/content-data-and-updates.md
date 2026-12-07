# 文本、声音数据与版本更新

## 文字与声音数据

`compactRuntime` 新增可选的 AES-256-GCM 文本表和声音封装。源码与原始声音继续可编辑，构建时生成密文；业务 JavaScript 直接运行，不使用 eval、Function、Worker 或代码包解压执行。

```js
const result = await compactRuntime({
  esbuild,
  terser,
  root,
  entryPoint: "src/main.mjs",
  targets: ["chrome110"],
  profile: {
    textProtection: true,
    audioProtection: { manifests: ["src/sounds.mjs"], mode: "external" },
  },
});
```

公开版默认不加密。`textProtection:true` 保护含汉字的字符串值；`{include:['An exact line']}` 可额外声明英文原句。字符串去重后加密为 ITXT1，网页同步认证与还原，保持原有启动顺序和模板插值语义。静态属性名、指令、正则、版权和单独的 HTML/JSON 不自动处理；报告给出保留项。加密后字节随机，不能再宣称相同输入产生相同构建字节。

`audioProtection.manifests` 指定只包含声音资源 URL 的清单模块，URL 从工程根目录解析。构建器把 MP3/M4A/WAV 的值改成声音描述符，检查原容器，并通过 FFprobe 核对完整音频帧。FFprobe 使用 PATH 或 `QA_FFPROBE`，不复制发行程序到仓库。

默认 external 模式输出合法的 `audio/<摘要>.json`，其中是 IAUD1 AES 密文的 Base64。构建适配器须把返回的 `result.files` 写入运行目录，并停止复制 `result.report.audioProtection.sources` 中的原声音；否则仍会交付明文音频。inline 模式也可选，但把所有声音塞进脚本会增大首屏下载量。

`SampleAudio` 在原来的 prepare/load 阶段下载、认证解密，再 decodeAudioData；沿用去重、超时、三次尝试、格式备选、缓存和卸载取消。play 不做下载、解密或解码。资源队列仍由作品调度，required 就绪之后再开始该段。视频不经声音入口处理。

浏览器需要密钥，所以密文不构成对浏览器使用者的真正保密，也不能保证任何平台接受。不把编码当成压缩：Base64 增大体积，加密不能代替音频编码优化。运行中、OCR 或语音识别仍能观察玩家看到或听到的内容。制作与发布审计可认证并还原原文、原始声音容器和摘要；普通文字或任意 Base64 不获得二进制资源豁免。目标平台规则须按实际发布政策核对。

## 内容地址与更新检测

`tools/release-update.mjs` 提供资源内容地址规划、复制、HTML/CSS 引用改写以及最终入口摘要检查。`finalizeReleaseUpdate` 为 app.js、styles.css 生成带内容摘要的文件名，并写出 release.json。未变资源继续使用相同内容地址，发生改变则换地址。保存的完整 SHA256 用于核对字节，不将短文件名当成身份认证。

运行入口先调用 `configureAssetRevisions(map,{revision:buildId})`。已知同作品资源通过 AssetLoader、SampleAudio 和 readMediaFile 自动使用新地址；直接 fetch 或原生元素 src 的代码可调用 `resolveAssetURL`。外域、data、blob 和未声明 URL 不动，原查询与片段保留。不清空浏览器缓存，也不删除存档。

```js
import { createReleaseMonitor } from "../src/index.mjs";
const monitor = createReleaseMonitor({
  project: "my-work",
  buildId,
  canReload: () => atSafePoint(),
  beforeReload: async () => saveCompletedProgress(),
  onChange: (state) => renderMyUpdateNotice(state),
});
monitor.start();
// 玩家选择更新后：monitor.requestReload();
// 进入安全节点后：monitor.safePoint();
```

模块不提供固定皮肤。启动、恢复联网、回到前台和前台每分钟检查 release.json；请求不复用 HTTP 缓存。只有新版脚本及样式的完整长度和 SHA 校验通过，才发出 available。缺文件、损坏、超时、无关作品或半发布不打断当前游玩。播放器可以选择“本轮结束后更新”；导航等待安全节点和保存钩子。保存钩子拒绝则保留当前页。卸载后不再提交晚到结果。

`buildBootReleaseGuard` 可生成内联启动检查，兼顾旧 HTML 引用已经撤下的旧脚本；主入口发出 startup-initialized 后由正式 monitor 接管。宿主需要有 update-notice、update-copy、update-reload 元素，外观仍由作品定义。共享模块仍是可选接法；公开小岛示例现已按用户要求接入作品自己的“保存并更新／稍后”提示，不提供跨作品的固定皮肤。

跨版本发现需要能够访问最新 release.json 的稳定地址。平台若把所有请求锁在旧的离线包里，页面就无法推断外面的新版。首次接入前已打开的页面也没有这段检查代码，需要重新进入一次。部署应先上传资源、最后切换清单和 HTML，并保留迁移期间仍在使用的旧资源；客户端不能补回已被服务器删除的资源。

## Vite 示例的资源版本发布

`tools/vite-release.mjs` 的 `versionedReleasePlugin` 为 Vite 提供接入：生成 virtual:release-info，按源码与资源字节计算构建 ID，构建完成后写 release.json。清单包含最终入口、样式及所有输出资源的完整 SHA256 和长度；嵌套的 Vite 内容地址可直接验证，不再假设脚本只能位于根目录。当前适配器要求一个入口和一张输出样式表，多入口或多样式需显式扩展适配器。开发服务器关闭线上更新检测。

图片、声音和脚本继续沿用 Vite 的内容地址和原有加载方式，浏览器更新时请求新地址；不会为了检测新版预先下载全站美术，也不在游玩中强行替换正在使用的资源。最终构建审计回读完整清单，更新提示先验证新版入口和样式。当前小岛生成 33 项资源记录，后续数量以实际构建为准。

小岛示例中的更新按钮等待拖动／涂画／拍照等操作结束，使用原存档键保存当前模型与镜头，保存成功后重新进入新版；写入失败则继续当前页面并提示稍后更新。操作说明对话框打开时，更新提示不抢占它；玩家可选稍后。入口初始化前还有内联检查器，在旧 HTML 的脚本已经撤下时提供更新路径。

本功能不等于发布动作：推送 main 更新源码及 Pages；GitHub Release 需要对应版本标签和发布记录。首次使用本功能之前已打开的旧版仍需手动重新进入一次，此后的版本可由已接入的检测器发现。

## 验证与公开边界

`tests/release-update.test.mjs` 覆盖内容地址、完整摘要、半发布、超时、并发、安全节点与取消；`tests/protected-content.test.mjs` 覆盖认证、Unicode、模板语义、同步启动、原文检查和声音生命周期。`tests/protected-audio.optional.mjs` 需要 FFmpeg/FFprobe，验证三种声音字节回读、sidecar、内嵌和最终审计，纳入 test:tools。`tests/vite-release.test.mjs` 验证完整资源清单、同版本资源变更和路径边界；`tests/island-release.optional.mjs` 从实际小岛构建验证发现新版、保存失败阻止导航及更新后存档镜头保留，纳入 test:browser。

AES 实现通过 npm 安装固定的 `@noble/ciphers 2.4.0`（MIT），构建保留完整许可证。仓库不包含密码、Key、账号、会话、生成服务或本机缓存；作品自己也不能把服务端凭据放进这种前端数据封装。桌面浏览器和工具测试不等于任何原生平台认证。
