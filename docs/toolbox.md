# 开发工具箱

这些工具只在开发端运行，不进入玩家包。先执行 `npm ci --ignore-scripts`；完整小岛仍可用 `npm run dev` 启动。Node 支持 22.12+，无需把机器路径写进源码。

## 安装与可选依赖

| 用途                           | 安装                                                          | 运行环境                                 |
| ------------------------------ | ------------------------------------------------------------- | ---------------------------------------- |
| 构建、静态审计、文案与规则检查 | `npm ci --ignore-scripts`                                     | Node                                     |
| 浏览器 QA                      | `npx playwright install chromium`                             | Node + Playwright Chromium               |
| 图集、菜单切图、媒体与音频     | `python -m pip install -r tools/qa/requirements.txt`          | Python 3.12+；音视频另需 FFmpeg、FFprobe |
| 字体子集                       | `python -m pip install -r tools/font-requirements.txt`        | Python                                   |
| 路径工坊                       | `python -m pip install -r tools/path-studio/requirements.txt` | Python                                   |
| ZIP 强压缩                     | `python tools/install-strong-zip-deps.py`                     | 当前平台的 Python + Zopfli 0.4.3         |

`QA_PYTHON` 可指定解释器，默认从 PATH 找 `python`；`QA_FFMPEG`、`QA_FFPROBE` 可指定二进制，也支持 PATH 或原 `FFMPEG`、`FFPROBE` 变量。仓库不附带 Python、FFmpeg、浏览器、模型权重。可把虚拟环境与缓存放在自己的项目 work/ 下。

`tools/install-build-deps.py` 和 `tools/qa/install-deps.py` 是兼容入口，均执行根 npm 锁文件的安装。旧的构建/QA 版本 JSON 只描述工具分组；跨平台依赖树以 package-lock.json 为准。`node tools/check-dependencies.mjs` 核对直接工具版本；它不宣称对已安装文件做了内容哈希验证。

## 项目工作流

`examples/island/project.json` 提供实际接入：

```sh
npm run workflow -- doctor --project examples/island/project.json
npm run workflow -- preview --project examples/island/project.json
npm run workflow -- verify --project examples/island/project.json
npm run workflow -- audit --project examples/island/project.json
npm run workflow -- release --project examples/island/project.json --dry-run
```

preview 是构建并审计当前产物，浏览器预览仍用 `npm run preview`；verify 执行测试后审计已有产物，先 build。doctor 和 dry-run 不运行构建/打包。release 即使 dry-run 也要求真实验收记录，日常修改不会自动改版本或生成 ZIP。archive/restore 用于加密归档，见[加密与压缩边界](experience/加密与压缩边界.md)。

复制配置到自己的项目时，明确 root、runtime、reports、delivery、versionFile，以及 build/pack 的 Node 脚本和参数。报告和交付必须在 runtime 外。`target: "browser"` 是普通网页配置；`target: "iqiyi"` 才选历史平台格式/体积配置。两者都不允许原生 Worker 或动态执行代码。

文档索引过期只在日常工作流中告警；docs:check 和 release 严格检查。修改文档后运行 `npm run docs:index`。

## QA、自动操作与文案

```sh
npm run build
npm run qa
node tools/qa/cli.mjs text-export --project examples/island/project.json
```

QA 产生 work/island-qa-chromium/index.html、JSON、截图、CPU profile 和 Playwright trace；不生成上传包。小岛适配器列出了实际访问的图鉴、天气、暂停路线，支持嵌套目录部署。布局检测包括文字裁切、遮挡、对比度、长文与空面板，另有 Canvas 文字探针和 axe 检查。规则中的 error 会阻断，review 供人工审阅。

`text-export` 导出 JSON 和 TSV 文案，保留模板表达式占位符与来源哈希。`text-plan --catalog work/text-catalog/catalog.json --edited work/text-catalog/edited.tsv` 生成修改计划，不直接覆盖源码；过期来源、占位符破损和冲突会报错。

`qa/autoplay.mjs` 给项目自有 driver 提供确定性运行器；`gesture-boundaries.mjs` 扫描成功/失败窗口；`rules.mjs` 与 `copy-review.mjs` 检查奖励账本、难度预算、隐藏内容与选择约定。项目需自行提供 contractAdapter；未配置的覆盖会列为缺口。浏览器自动操作不等于真人趣味性、实际客户端或真机性能验证。

## 音频裁切与循环

裁切已有音频、给指定片段做交叉淡化，或搜索首尾较接近的循环候选；不生成音乐。所有输入、计划与输出都在所选项目内，不覆盖母版。下面的时间和 BPM 只是格式示例，需改为实际音乐参数。

在仓库内创建 work/audio/cuts.json：

```json
{
  "clips": [
    {
      "id": "tap",
      "source": "work/audio/master.wav",
      "start": 0.2,
      "end": 0.7,
      "format": "m4a",
      "fadeMs": 3
    },
    {
      "id": "loop",
      "source": "work/audio/master.wav",
      "start": 0,
      "end": 12,
      "format": "m4a",
      "loop": true,
      "crossfadeMs": 80
    }
  ]
}
```

```sh
node tools/qa/cli.mjs audio --project examples/island/project.json --plan work/audio/cuts.json --out work/audio/cuts
```

自动找候选的 work/audio/loops.json：

```json
{
  "source": "work/audio/master.wav",
  "searchStart": 0,
  "searchEnd": 120,
  "minSeconds": 8,
  "maxSeconds": 16,
  "bpm": 120,
  "bars": [4, 8],
  "crossfadeMs": 80,
  "candidates": 3
}
```

```sh
node tools/qa/cli.mjs audio-loop --project examples/island/project.json --plan work/audio/loops.json --out work/audio/loops
```

未指定 BPM 时按声学相似度搜索，不声称识别了节拍。报告含母版哈希、实际编码、候选时间、数值接缝、静音、音量与削波检查，并输出重复播放试听文件。交叉淡化会改变有效循环长度。auditionStatus 保持 not-auditioned，必须试听后选择；自动搜索不能替代保留整曲的要求。本例小岛直接复用原作品完整约 223 秒音乐，没有重新截成短循环。

`media-audit` 会按实际文件解码图片帧、字体表及完整音视频，拒绝把 PNG 改名成 JPG、把音频改名成视频等情况。结构审计与实际解码是两个独立步骤。

## 路径工坊与 SVG 绑骨

```sh
python tools/path-studio/server.py
```

打开 http://127.0.0.1:43876。导入 PNG/JPEG/WebP，可框选、提取色块/线稿/透明轮廓、命名路径、设落脚点并导出 SVG 或引擎素材 JSON。分层 SVG 入口可把已有命名部件自动绑骨，导出可在 Rigby2D 编辑器继续检查的 .rigby 工程，保留原矢量与小幅试摆动画。复杂 SVG 样式、骨骼和权重需要人工检查；这不是通用游戏编辑器。

普通描摹无需模型。可选主体抠图需自行安装 MobileSAM、PyTorch 和合适权重，设置 MOBILESAM_SOURCE、MOBILESAM_CHECKPOINT；独立解释器可设 MOBILESAM_PYTHON。仓库不下载或分发这些权重，也不替其声明许可。未配置时界面禁用该选项。服务只监听本机，勿改成公开网络服务。

## 素材、构建、审计与 ZIP

- `prepare-menu-art.py --plan PLAN.json --out OUT`：按母图 SHA256 和明确裁切框准备无损 WebP、九宫格参数、内容边距及审阅图，拒绝不安全裁切与覆盖。计划键包括 root、source、sourceSha256、components；每项含 id、role、crop、maxSide，可选 slice、contentInsets。crop 为 [左,上,右,下]。
- `build-texture-atlas.mjs` / `texture-atlas.py`、`subset-fonts.py`、`compact-model-json.mjs`、`pixi-static-build.mjs`：见[原工具指南](tools.md)。
- `modern-build.mjs`：可导入 compactRuntime，传入 esbuild、terser、root、entryPoint、targets；比较正常 JavaScript 构建候选，保留许可，不用运行时解码器。projectVariant 提供可复现的项目标识符分配，不是加密或防抄保障。
- `release-audit.mjs` / `platform-audit.mjs`：文件实际格式、入口、体积、重复大小写路径、开发文件、脚本伪协议、动态执行与原生 Worker 检查。Fake Worker 协作调度是页面内能力，可以使用。
- `official-policy-audit.mjs POLICY.json REPORT.json`：可选平台源码检查，配置显式 sources 和 sdk.path/sdk.sha256；SDK 由使用者合法取得。检查声明源码与 SDK 哈希，不代表平台认证。历史平台格式配置保存于 iqiyi-package-policy.json；提交前核对官方最新规则。词汇限制是项目自选规则，默认不禁止“游戏/game”。
- `release-fingerprint.mjs`：按公开相对路径、版本和实际字节计算发布指纹。
- `pack.mjs RUNTIME OUTPUT.zip --profile browser --milestone RECORD.json`：真实发布时才运行。profile 省略时选历史 iqiyi 配置；标准 ZIP 的 STORE/DEFLATE，文本可用 Zopfli 强压缩缓存，逐文件校验解压字节、CRC 和 SHA256；保留许可目录，不改图片/音频质量。适合小型作品包，不支持 ZIP64。

发布记录包含 kind=prelaunch-major、status=ready、milestone、version、summary，以及列出已完成验证的 verification 数组。明确用户要求的小版本交付也支持 kind=explicit-user-request 和 authorization（source=current-human-request、text 为实际要求）；不要复制虚构的验收记录来绕过检查。工具不会自动生成该记录。

## 验证入口

```sh
npm test
npm run build
npm run platform:check
npm run test:tools
npm run test:browser
npm run build
node --test tests/island-controls.optional.mjs
npm run docs:check
npm run source:check
```

基础测试不要求安装浏览器、FFmpeg 或 Zopfli。test:tools 需 Python QA 依赖、FFmpeg/FFprobe 和 Zopfli；test:browser 需 Playwright Chromium。CI 分别安装这些依赖并运行相应检查。
