# 平台能力与启动读取预警

## 何时启用

爱奇艺能力检查是开发侧的可选目标配置，普通浏览器项目不默认套用它。规则按[官方手册能力表、授权说明与API清单](https://pages.iqiyi.com/up/interactive-app.html#s2-4)核对；抓取日期、页面SHA256和摘要保存在`tools/platform-capability-source.json`。未列入清单不等于平台已经明确禁止，需要结合目标客户端核对。

构建时把`compactRuntime`的`profile.target`设置为`'iqiyi'`。构建报告的`platformCapabilities.warnings`定位最终压缩代码，`sourceWarnings`给原始已纳入构建的JS位置；源码中可能含摇树删除的分支，最终代码是产物依据。非JS或不可读的源码位置列在`sourceInspectionSkipped`。

仅检查现有目录，不生成ZIP：

```sh
node tools/platform-audit.mjs dist/island --profile iqiyi
```

`auditRelease`默认使用爱奇艺策略，浏览器项目传入`policyFor('browser')`。`pack.mjs`的`--profile iqiyi`在已有打包检查中输出能力预警，`--profile browser`保留通用浏览器行为。正式打包仍需要真实里程碑记录；普通修改不自动发布或提高版本号。

## IndexedDB启动风险

IndexedDB允许使用，只提示风险，不因它阻止构建或打包。检测到相关入口、探测或常见别名时，报告`PLATFORM_INDEXEDDB_STARTUP_REVIEW`：

> 启动阶段尽量不要读取IndexedDB。数据库/对象仓库未创建、打开受阻、读取失败或一直等待，如未妥善处理可能导致应用卡顿或无法运行。优先在可操作后后台读取；必要读取须限时并处理失败，不能阻断进入和游玩。

首次启动无数据库、其他连接阻塞打开、读取拒绝、读取一直pending都应验收。失败保留旧存档，不把读取失败当成“没有存档”并自动覆盖。现有数据可以晚些准备，非必要读取不要放进首屏必需依赖。官方另有17.9.2+以Native Storage作为主存储的说明；这不等于浏览器存储全部不受支持。

报告区分顶层引用与函数体引用，`startupTiming`始终明确静态分析无法证明真实执行时机；能力探测本身也不等于已经卡住启动。检查器不会自动重写应用启动流程或劫持数据库接口。

## 报告与范围

警告提供`file/line/column/snippet/api/detail/policySource`，保存在包外的审计JSON和ZIP清单，终端也显示位置，不增加玩家弹窗。`warnings`与硬门槛用的`issues`分开，`passed`仅表示硬门槛通过；`requiresReview`表示还有待核对内容。

- 浏览器定位、分享、震动、方向和传感器入口：核对官方接口与生命周期。
- 相机/麦克风取流：官方允许取得Camera/Microphone授权后调用getUserMedia；静态检查不能证明异步授权顺序，提示核对授权门。
- 已知敏感浏览器入口、未收录的原生组名/方法、动态计算的属性与方法：单列待核对，不推断权限请求成功。
- 覆盖JS及HTML/SVG/XML可执行脚本和事件，常见全局别名/解构、静态拼接、可选链、Reflect和call/apply；常见Base64脚本/SVG/HTML在限额内还原检查，并同时记录容器位置和解码位置。

注释、普通字符串、局部同名参数与普通对象数据不作为权限调用。正常Canvas/WebGL、资源fetch、data/blob、FileReader、sessionStorage、Cookie与Cache API不因缺少原生方法名误判成权限违规。原有动态执行与Worker硬门槛继续执行。此工具不是完整JS沙箱或任意数据流证明，也不代替目标客户端和启动故障场景验收。
