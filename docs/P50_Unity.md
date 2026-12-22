# P50 独立 Unity WebGL 实包验证

后续已接入[创作者上传自动优化](P51_Creator_Optimization.md)。该验证从原始 Web 导出目录重新生成 ZIP，通过真实上传接口生成分片。以下保留 P50 手工预处理结果作为历史基线。

《星环点亮》使用项目内 [C# / jslib 适配器](../Client/Samples/engines/unity/) 和原创 [WebGL 自测场景](../Client/Samples/engines/unity/probe/)。点击三次，三颗卫星依次亮起。脚本在本仓库的 `test-results/p50/unity/star-*` 创建新项目并生成独立场景。自测不打开已有 Unity 或团结工程，不在线申请授权，不安装引擎。

## 环境和范围

本机预检找到带 WebGL 构建模块的 Unity 2022.3.62f3c1 和团结 2022.3.62t11、2022.3.62t13。实际导出使用第一个 Unity 编辑器。团结两套安装仅确认了程序及模块目录。Windows 同机执行 Unity IL2CPP、WebGL 2、Chromium 触控模拟和本地双 API 服务，未发往公网。

## 复测

先完成 P50 站点和服务构建。若自动探测未命中，可通过 `P50_EDITOR` 设置已授权的可执行文件路径，必要时通过 `P50_EDITOR_VERSION` 指定对应项目版本。

```powershell
node Common/Tools/p50-unity.mjs --preflight
node Common/Tools/p50-unity.mjs
node Server/tests/p50-unity.mjs
```

- [导出脚本](../Common/Tools/p50-unity.mjs) 创建新工作目录，复制适配器和独立脚本，运行 `LocalBuild.Export`。`--preflight` 只检查程序及模块所在目录。Unity 的实际授权和工具链可用性以本次成功导出为准。每次全量导出生成一个新项目。
- 仅调整启动模板、压缩和打包时，执行 `node Common/Tools/p50-unity.mjs --package-only`，读取上次成功构建输出。修改 C# 或 jslib 须重新导出。导出日志在项目的 `export.log`，`last.txt` 指向上次成功项目。
- [自测脚本](../Server/tests/p50-unity.mjs) 使用 6630、16630 和对应站点端口。与 [P44 / P48](P44_P48_Services.md) 的测试串行运行。用本地临时账号上传两个同源 ZIP，经过实际上传、快照、隔离浏览器试跑、暂停恢复和本地模拟发布。测试核实实际成绩和关卡写入，并在手机布局切换周榜、关注榜。
- `test-results/p50/unity` 下保留 `star-unpacked.zip`、`star-probe.zip`、`checks.json` 以及首屏、触控、旋转和榜单截图。所有导出物仅做本机复现，未加入正式推荐目录。截图可用来分辨 SDK 连接成功与 WebGL 已实际绘制。

## 性能与兼容

原始 Wasm 为 7,091,369 字节，运行框架 JavaScript 为 319,752 字节，Unity 数据为 1,793,806 字节。保持相同场景和原始引擎文件，比较以下包。

| 模式 | 处理方式 |
|---|---|
| 对照 `star-unpacked` | 未压缩 Wasm 分片、框架和数据。服务端仍校验整个 ZIP |
| 首轮压缩 | WebAssembly 按 4 MiB 拆成独立 Brotli 分片，框架使用 `.jsbr`，数据文件保持原始形态 |
| `star-probe` | 在前者基础上将 Unity 数据静态压成 `.databr`，浏览器原生解压 |

加载脚本为 Wasm 提供流式响应，避免在包装层拼接完整模块。Unity 数据读取使用完整解压后的字节长度，避免将压缩长度误作运行时长度。服务只返回上传时已校验的静态文件，无需每请求解压或转码。服务器必须保留 Brotli 内容编码。播放器使用单一 WebGL 2 画布，像素比固定为 1。不支持 WebGL 2 时不能运行此 Unity 构建，平台渲染器降级无法把现成引擎包转换成 Canvas。

首轮在同机未限速 Chromium 中，原始包试跑的首屏资源为 9,232,704 字节，压缩框架和 Wasm 后为 3,889,374 字节。两包完成首屏、输入和暂停恢复，三次模拟触控写入个人成绩 3、一次通关和 `all-three` 成就。390×844 与 844×390 截图核对了卫星状态和分数。

## 追加数据压缩后的同机实测

最终复测使用相同原始 Unity 导出，更新了两包的启动脚本。快照对应本机 `test-results/p50/unity/checks.json`。以下数字来自每包各一次本地未限速冷启动，先跑对照包，再跑优化包。

| 模式 | ZIP 字节 | 首屏响应字节 | 就绪 | 首次交互 | 暂停后恢复 | 首屏提醒 |
|---|---:|---:|---:|---:|---|---|
| 对照 | 3,170,538 | 9,232,826（8.81 MiB） | 2,508 ms | 2,607 ms | 通过 | 有 |
| 静态 Brotli | 2,403,243 | 2,416,175（2.30 MiB） | 2,357 ms | 2,461 ms | 通过 | 无 |

首屏响应字节减少 73.8%，低于 3 MiB。压缩后两块 Wasm 分别为 1,008,190 与 821,721 字节，框架为 61,296 字节，数据为 497,062 字节。手动核对了游戏列表的本作榜单入口和 320×568、844×390 两种尺寸的周榜、关注榜，当前玩家分数为 3。

首屏字节按首屏前发起请求的响应体统计，与 ZIP 文件大小、解压后运行内存及 GPU 显存分开。具体毫秒数受主机负载、浏览器缓存及启动顺序影响。实机 Safari、Android、WebView、长时间内存、弱网和真实手柄仍待验收。此结果只覆盖该小场景，不能直接外推到任意引擎游戏。
[传输明细](assets/p50/unity.json) · [点击得分](assets/p50/unity-portrait.png) · [横屏画面](assets/p50/unity-landscape.png)
