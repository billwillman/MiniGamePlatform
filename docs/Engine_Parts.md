# Unity 与 Godot 引擎拆包工具

**发布游戏可直接使用[创作者中心](http://127.0.0.1:6503/)**。上传完整标准 Web 导出 ZIP 后自动拆分、压缩、试跑，原包可下载。详见[输入范围、保留策略与双引擎结果](P51_Creator_Optimization.md)。下面是独立的手动拆分和还原工具。

[打开本机拆包页](http://127.0.0.1:6508/) · [工具代码](../Common/Tools/engine-parts.mjs) · [样例完整导出和实测](P40_P50_Integration.md)

## 给作者

1. 在仓库根目录用 `pnpm run tools:parts` 或 `node Common/Tools/engine-parts.mjs --serve` 启动工具。打开上面的本机链接。服务只监听 127.0.0.1，不需要账号。
2. 选择 Unity 或 Godot，放入已导出的原始 `.wasm`，也可以用只含一个原始 Wasm 模块的 ZIP。ZIP 内可有其他文件，工具只选取 Wasm。不识别 .unityweb 或已经做过 Brotli、gzip 的 Wasm。需要时关闭引擎自带导出压缩并重新导出。
3. 点击「生成分片」，等待本机服务压缩、解压回读并核对内容，再点「下载 ZIP」。生成的 `parts.json` 记录顺序、原始长度、压缩长度、各片和原始文件的 SHA-256。Unity 采用 `part-0.wasmbr` 命名，Godot 采用 `runtime-0.wasmbr`。两者分别按 4 MiB 和 4,930,000 个原始字节起分。压缩后超过 1 MiB 的片会继续对半拆分。
4. 如需核对，切换到「还原」，上传刚才生成的 ZIP。下载包内包含 `star.wasm` 或 `moon.wasm`，可与原始文件比较。无清单时仅对本项目对应命名的轻量样例包做兼容。支持还原 Unity 的 `star.framework.js` 和 `star.data`，Godot 的 `moon.js` 和 `moon.pck`。这些来自样例上传包中现有的对应文件，不会从 Wasm 中生成资源或恢复源工程。无清单的历史包须自行对照原始文件。

**手动工具产物需自行接入。** 拆分后的 ZIP 只提供引擎分片和清单。启动脚本要根据实际片数和相应前缀逐片读取，按序构造 WebAssembly 流，资源服务须对压缩文件回送 `Content-Encoding: br`。可参考[Unity 启动脚本](../Client/Samples/engines/unity/probe/boot.js)和[Godot 启动脚本](../Client/Samples/moonhop/main.js)。把配套 JS、数据、游戏入口、SDK、封面与清单等放入正式上传包。独立网页工具不向后台上传。创作者站调用同一套分片逻辑，由服务端适配加载并验证草稿。为控制首屏，仍要检查引擎裁剪和哪些资产可以推迟到实际需要时才请求。

## 命令行

在根目录执行，按实际情况替换源文件和输出路径。输出目录需已存在，遇到同名文件会停止，保留原文件。

```powershell
node Common/Tools/engine-parts.mjs unity .\Build\Game.wasm .\unity-parts.zip
node Common/Tools/engine-parts.mjs godot .\web-export.zip .\godot-parts.zip
node Common/Tools/engine-parts.mjs restore .\godot-parts.zip .\godot-restored.zip
```

只在本机处理已获授权的文件。网页模式使用回环地址，输入和输出在内存处理，保存由浏览器下载完成。输入和选中内容解开后分别限制在 64 MiB 内，ZIP 最多 500 项，每片解码上限 8 MiB。网页工具一次只处理一个任务，并发请求返回 429。此工具独立于在线服务，不向作者账号、游戏库或 CDN 写入文件。平台上传仍适用单独的配额与推荐规则。

## 复测

运行 `node Common/Tools/engine-parts/test.mjs`。已在本机用 Unity 原始 Wasm 和包含 Godot 原始 Wasm 的 ZIP 做回读，逐字节核对，同时从两份样例发行包中核对运行文件。缺片、错片、损坏片和多 Wasm 输入均被拒绝。浏览器测试另外用最小模块验证两种移动视口的表单、下载和还原。未导出本地样例时脚本会用最小模块，报告中的 `sampleMatches` 会标明是否验证了样例。

[实测记录](assets/p50/parts.json) · [手机布局](assets/p50/parts.png)
