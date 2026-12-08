# 能力地图与边界

核心源码 src/ 共 115 个运行时 .mjs 模块，另有类型入口 index.d.ts。本页按源码归类，每个模块都能直接打开；数量不是成熟度评分，也不把未提取的项目方案算成已经具备的通用能力。

## 如何判断能力属于哪一层

- 核心模块：调度、资源、输入、几何、状态与规则，按需引用。
- 可选适配器：Pixi、Rigby、Matter 或宿主桥接，由项目选择和提供外部实现；不要求换掉已有核心循环。
- 开发工具：字体、图集、路径工坊、QA、音频和打包，在开发端使用，不进入玩家包。
- 完整作品：本仓库附《养一个岛》48×48、24 种动物模式，含自有原曲。它展示组合方式，不承诺所有模块都附完整作品。

## 全部运行时模块

### 调度、生命周期与短局状态

统一帧宿主、场景清理、迟到任务隔离、短局计划与完成记录。

[frame-host](../src/frame-host.mjs)、[render-lifecycle](../src/render-lifecycle.mjs)、[scene-scope](../src/scene-scope.mjs)、[latest-task](../src/latest-task.mjs)、[micro-session](../src/micro-session.mjs)、[runtime-metrics](../src/runtime-metrics.mjs)、[engine-profile](../src/engine-profile.mjs)、[completion-ledger](../src/completion-ledger.mjs)、[round-buffer](../src/round-buffer.mjs)、[round-plan](../src/round-plan.mjs)、[round-recipe](../src/round-recipe.mjs)。

边界：宿主和项目仍需成对注册清理；不是完整通用场景编辑器。

可选分批准备：[cooperative-steps](../src/cooperative-steps.mjs)，不新增动画循环。

### 资源与共享租约

优先级加载、取消与重试、首屏/下一段就绪、内容哈希、资源租约与引用计数。

[asset-loader](../src/asset-loader.mjs)、[resource-pipeline](../src/resource-pipeline.mjs)、[resource-pool](../src/resource-pool.mjs)、[stage-loader](../src/stage-loader.mjs)、[loading-state](../src/loading-state.mjs)、[loading-indicator](../src/loading-indicator.mjs)、[content-hash](../src/content-hash.mjs)、[media-file](../src/media-file.mjs)。

可选资源准备：[classic-module](../src/classic-module.mjs)、[resource-recovery](../src/resource-recovery.mjs)，接入和失败契约见[启动与按需准备](startup-performance.md)。

边界：引用计数由取得/释放租约控制，不会自动识别项目里任意变量的使用。

### 插件与外部渲染器

插件依赖顺序、安装/卸载、可选 Pixi 与 Rigby 工程/矢量接入。

[plugin-registry](../src/plugin-registry.mjs)、[pixi-adapter](../src/pixi-adapter.mjs)、[rigby-project](../src/rigby-project.mjs)、[rigby-svg](../src/rigby-svg.mjs)。

边界：不含版本范围求解、异步安装或通用热替换；Pixi 静态构建见工具指南。

### 绘制、贴图与画质

Canvas/WebGL 绘制入口、图集、九宫格、贴面与离屏缓存、自适应画质和透视表面。

[render-surface](../src/render-surface.mjs)、[sprite-atlas](../src/sprite-atlas.mjs)、[adaptive-quality](../src/adaptive-quality.mjs)、[canvas-compat](../src/canvas-compat.mjs)、[nine-slice](../src/nine-slice.mjs)、[art-panel](../src/art-panel.mjs)、[scene-materials](../src/scene-materials.mjs)、[view-policy](../src/view-policy.mjs)、[surface-raster](../src/surface-raster.mjs)、[surface-patch](../src/surface-patch.mjs)、[surface-projection](../src/surface-projection.mjs)、[deform-patch](../src/deform-patch.mjs)、[book-patch](../src/book-patch.mjs)。

位图缓存：[raster-image](../src/raster-image.mjs)，准备期间保留原画布，显式释放快照。

边界：轻量精灵入口不是完整 WebGL 场景图；Canvas 回退不提供完整纹理 RGB 染色。

### 空间、地形与遮挡

H2D 投影、深度排序、连续高度场、地形网格、可见段和空间遮挡。

[h2d-camera](../src/h2d-camera.mjs)、[depth-stage](../src/depth-stage.mjs)、[height-field](../src/height-field.mjs)、[height-mesh-gl](../src/height-mesh-gl.mjs)、[height-terrain](../src/height-terrain.mjs)、[path-geometry](../src/path-geometry.mjs)、[spatial-lines](../src/spatial-lines.mjs)、[spatial-occlusion](../src/spatial-occlusion.mjs)、[procedural-golf-terrain](../src/procedural-golf-terrain.mjs)。

边界：使用各模块明确的几何模型；不声称任意 3D 模型、网格与物理都能通用互换。

### 骨骼、形变、动作与接触

关节层级与 IK、分层精灵、形变、动作线索、道具接触及可回放时空轨迹。

[rig-2d](../src/rig-2d.mjs)、[articulated-sprite](../src/articulated-sprite.mjs)、[ink-motion-body](../src/ink-motion-body.mjs)、[fish-shape](../src/fish-shape.mjs)、[cue-track](../src/cue-track.mjs)、[prop-contact-track](../src/prop-contact-track.mjs)、[spacetime-tracks](../src/spacetime-tracks.mjs)、[contact-response](../src/contact-response.mjs)。

边界：Rigby 路径工坊提供专门工具链；没有统一覆盖所有对象的补间/动画编辑器。

### 物理与规则原语

外部 Matter 物理关系适配、地形球/球体固定步长碰撞、抛接与倾斜板。

[physics-relations](../src/physics-relations.mjs)、[terrain-ball](../src/terrain-ball.mjs)、[terrain-sphere](../src/terrain-sphere.mjs)、[ballistic-catch](../src/ballistic-catch.mjs)、[tilt-board](../src/tilt-board.mjs)。

边界：Matter 由调用者提供；这些模块不是完整通用 3D 刚体/软体系统。

### 输入、坐标与演示

手势识别、坐标换算、触控表面、顶部内置输入法、倾斜控制、示范与虚拟手指。

[gesture-input](../src/gesture-input.mjs)、[coordinate-space](../src/coordinate-space.mjs)、[interaction-surface](../src/interaction-surface.mjs)、[built-in-input](../src/built-in-input.mjs)、[pinyin-characters](../src/pinyin-characters.mjs)、[tilt-controller](../src/tilt-controller.mjs)、[first-round-demo](../src/first-round-demo.mjs)、[virtual-finger](../src/virtual-finger.mjs)、[tap-cue](../src/tap-cue.mjs)、[text-filter](../src/text-filter.mjs)、[visible-targets](../src/visible-targets.mjs)。

边界：虚拟手指可验证输入链路，不能代替真人难度和可玩性判断。

### 存档、宿主与运营接口

可观察保存状态、宿主桥接、能力/录音/目录适配、奖励广告回执、排行与报告。

[autosave](../src/autosave.mjs)、[storage-adapter](../src/storage-adapter.mjs)、[platform-bridge](../src/platform-bridge.mjs)、[official-capabilities](../src/official-capabilities.mjs)、[official-audio-input](../src/official-audio-input.mjs)、[official-directory](../src/official-directory.mjs)、[official-reward-ad](../src/official-reward-ad.mjs)、[rank-telemetry](../src/rank-telemetry.mjs)、[rank-highlights](../src/rank-highlights.mjs)、[report-envelope](../src/report-envelope.mjs)。

边界：宿主 API/SDK 和权限须由项目自行接入；不分发原生 SDK，也不保证所有客户端可用。

### 页面内协作计算

用 MessageChannel 切片执行任务的页面内协作方式，可用于平台没有 Worker 的情况。

[cooperative-task](../src/cooperative-task.mjs)。

边界：即常说的 Fake Worker：不创建系统线程，重任务仍需主动分段与让出执行权。

### 环境与视觉反馈

光照、风、草地、笔触、遮罩、反馈节奏和小型合成音。

[environment-light](../src/environment-light.mjs)、[wind-controller](../src/wind-controller.mjs)、[grass-field](../src/grass-field.mjs)、[grass-ground](../src/grass-ground.mjs)、[meadow-field](../src/meadow-field.mjs)、[ink-shader](../src/ink-shader.mjs)、[ink-stroke](../src/ink-stroke.mjs)、[stroke-mask](../src/stroke-mask.mjs)、[feedback-timing](../src/feedback-timing.mjs)、[sample-audio](../src/sample-audio.mjs)。

边界：这些是视觉/反馈组件；sample-audio 不等于音频工作站。

### 玩法与生态模型

生境、合并、轮廓适配、队列/卡轨、赛舟、落针、堆叠、摆放和能量等已有规则模块。

[habitat-world](../src/habitat-world.mjs)、[merge-world](../src/merge-world.mjs)、[silhouette-fit](../src/silhouette-fit.mjs)、[order-strip](../src/order-strip.mjs)、[card-track](../src/card-track.mjs)、[boat-race](../src/boat-race.mjs)、[pin-drop-world](../src/pin-drop-world.mjs)、[stack-cleaver](../src/stack-cleaver.mjs)、[paw-watch](../src/paw-watch.mjs)、[drag-placement](../src/drag-placement.mjs)、[energy-ribbon](../src/energy-ribbon.mjs)、[tail-energy](../src/tail-energy.mjs)、[tail-ledger](../src/tail-ledger.mjs)、[jumping-crowd](../src/jumping-crowd.mjs)、[menu-state](../src/menu-state.mjs)、[definition-variants](../src/definition-variants.mjs)。

边界：是可读、可改、可组合的专用模型，不代表每个模型都附完整成品游戏或通用适配。

### 内容数据与更新

[asset-revisions](../src/asset-revisions.mjs)、[release-monitor](../src/release-monitor.mjs)、[protected-audio](../src/protected-audio.mjs)、[text-table](../src/text-table.mjs) 提供资源内容地址、已校验更新提示和可选的数据还原；接法与边界见[文本、声音数据与版本更新](content-data-and-updates.md)。前端密钥不是保密凭据，平台发现更新仍需要可访问最新版本清单的地址。

[index.mjs](../src/index.mjs) 是聚合入口；也可直接导入单个模块。类型声明覆盖程度以 [index.d.ts](../src/index.d.ts) 为准，不声称已有完整统一声明。

## 对几个容易低估或高估的点

插件注册器可以接入不同专用工具，但“能接”依赖适配代码、资源所有权和生命周期约定，不能由“万能插”推导出任意库都可直接放进去运行。Pixi 的场景图、滤镜等属于可选渲染器能力，轻量 WebGL 入口仍有自身边界。

字体并非完全没有：已有字体子集、缺字检查和实际字体解码工具；字体授权、字符来源以及动态内容的字库范围需项目决定。引用计数也已有 ResourcePool：多个场景分别领取同一资源的租约，最后一份释放后才销毁，避免一个场景离开就删掉另一个场景仍使用的纹理。

骨骼不仅是说明文字：Rig2D、分层精灵、Rigby 工程与 SVG 适配、路径工坊自动绑骨和接触轨迹均有代码。但它们各有数据约定，不能当作统一通用动画编辑器。

平台没有 Worker 时可直接使用 cooperative-task 的页面内协作调度，不尝试创建原生 Worker。目标平台打包门禁遇到 Worker、SharedWorker 构造或 ServiceWorker 注册会报“目标平台不支持 Worker”；Fake Worker 的名称、注释和页面内 MessageChannel 调度不因此被禁。

## 工具与验证在哪里

[开发工具箱](toolbox.md) 列出 46 个此次补入的旧工具/配置及其组合入口，涵盖路径工坊、规则/文案/浏览器 QA、真实媒体解码、裁切和循环音、菜单切图、构建候选、历史平台配置、发布审计与标准 ZIP 强压缩。它与首批公开的静态 Pixi、图集、字体和归档工具共同组成工具链。

单元测试、桌面浏览器、媒体解码、实际宿主客户端和真人试玩是不同证据。自动通关不能证明有趣，CPU profile 不代表 GPU 耗时，桌面触屏视口不等于真机。各工具将未声明路线与未验证内容列为缺口。
