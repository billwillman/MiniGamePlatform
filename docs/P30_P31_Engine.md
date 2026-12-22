# P30 轻量 Web 模板与 P31 首屏试跑

> 本页保存 P39 历史结果。P50 起已按[官方指南](https://play.taptap.com/create/)调整提醒阈值，首屏建议低于 3 MiB，推荐上限 4 MiB。见[当前实测](P40_P50_Integration.md)。

本轮以 [月球接力](../Client/Samples/moonhop) 的 2D GDScript 场景为对象。**首屏从 9.37 MiB 降至 3.47 MiB，传输量减少 62.99%**。轻量版符合 4 MiB 推荐上限，仍会出现 2 MiB 提示。受限模拟中，轻量版距离 8 秒就绪期限仅余 269 ms。其他游戏需要按自己的场景依赖重新验证裁剪项。

## 第一轮完整对照

以下为本机同一双实例环境中，每款包各一次常规试跑和一次受限试跑。屏幕尺寸均为 390 × 844。时间从开始装载计起，单位为毫秒。接管以 SDK 第一次报告 play 为准。查看[完整请求明细和缓存记录](assets/p39/engine/trials.json)与[轻量包摘要](assets/p39/engine/verified.json)。

| 作品与触控截图 | 常规首屏传输 | 常规就绪 / 接管 | 受限就绪 / 接管 | 发布结果 |
|---|---:|---:|---:|---|
| [Godot 标准模板](assets/p39/engine/standard.jpg) | 9,829,636 B | 811 / 915 | 超时 | 社区通过，推荐送审返回 409 |
| [Godot 轻量模板](assets/p39/engine/compact.jpg) | 3,638,249 B | 498 / 590 | 7,731 / 7,951 | 社区与推荐通过 |
| [云端信号 HTML5](assets/p39/engine/skyline.jpg) | 14,000 B | 35 / 110 | 292 / 422 | 社区与推荐通过 |

标准版使用归档的 P27 包，轻量版使用本次 SDK、加载器与自编译模板。两种模板的常规截图内容一致，游戏资源包均为 4,332 B，WASM 从 37,685,705 B 降至 19,398,318 B。运行库由两块共 9,496,782 B 的 gzip 数据换为五块共 3,333,698 B 的 Brotli 数据。上传 ZIP 由 9,603,202 B 降至 3,453,536 B。上述变化包含引擎裁剪、压缩方式和加载器的共同影响。

三款常规试跑和两款成功启动的受限试跑均验证了触控与暂停恢复。标准版受限试跑在两个大文件仍未完成时终止，报告只统计到 332,854 B 的完整响应。该数字不能代表首屏总量。额外的独立 Chromium 诊断曾出现 WebGL 上下文丢失和空白画面，即使当时 SDK 已报告就绪。本轮归档截图已人工核对，仍需在真机验证连续切换和图形恢复。

## 复现

在平台根目录执行。需要 Python 3、SCons、已激活的 Emscripten SDK、标准版 Godot 4.6.1 编辑器及配套许可。本机使用 SCons 4.10.1、Emscripten 6.0.12。已有编辑器、标准模板和许可时可跳过第一行。如果未设置 `EMSDK`，将下方参数换成本机 SDK 目录，目录中应包含 `.emscripten`。集成检查还需要已准备好的本机 PostgreSQL 与 Playwright Chromium。

```powershell
python Common/Tools/p21-template.py --win64
python Common/Tools/p30-template.py --emsdk $env:EMSDK --jobs 15
node Common/Tools/p21-sample.mjs --p30 --godot
node --test Server/tests/p30-quality.test.mjs
pnpm run build:p39
node Server/tests/p30-engine.mjs
pnpm run build:p39
Get-FileHash -Algorithm SHA256 test-results/p30/samples/moonhop.zip,Server/dist-p39/samples/moonhop.zip
node Common/Tools/p39.mjs --require-compact
```

1. 第一次 `build:p39` 准备支持新格式的服务和试跑页。没有匹配的验证记录时，[构建脚本](../Common/Tools/publishing.mjs)保留可用的标准包。无需为日常平台构建安装引擎编译环境。
2. `p30-engine.mjs` 直接上传候选 ZIP，复测两个版本的功能、字节计量、社区与推荐审核、文件授权和缓存。完整命令成功后写入 `test-results/p30/checks/verified.json`。受限环境结果单独记录，超时不影响常规推荐体积判断。只跑 `--baseline` 或 `--standard-only` 不产生新验证凭据。
3. 第二次构建校验 ZIP 的 SHA-256。只有候选包和验证记录匹配时才选入 `Server/dist-p39/samples/`。第一轮轻包的摘要是 `32ccf326934fa4e16e2685715eb846757269bdd7e3ecaabfbfc57db49d9da8af`。重新导出后以当前试跑生成的摘要为准。设置 `P39_STANDARD_GODOT=1` 可强制选用标准对照包。
4. 最后一行运行集成回归。当已打包文件和候选包不一致或缺失时，`--require-compact` 让回归明确失败。独立复测引擎时可只执行前面的构建、试跑和摘要核对步骤。

[模板脚本](../Common/Tools/p30-template.py)使用 Godot 4.6.1 官方源码发布包，按 SHA-512 清单校验后解压到 `test-results/p30/`。编译缓存也放在这里。脚本去掉临时源码里指向共享 SDK 的重复头文件目录，交由 em++ 解析本次隔离缓存的 sysroot。Windows 命令只调整子进程 PATH。没有可用模板时，显式导出命令失败，不会把标准版标记成轻量版。

- 单线程 WebGL 2，保留 GDScript、基础文本服务与 FreeType，关闭 3D、高级 GUI、2D/3D 物理与导航，按体积优化并开启完整 LTO。游戏仍从原有场景与脚本导出 PCK。
- 关闭 `javascript_eval` 的负例可以编译，浏览器却无法进入游戏。该版本的 `platform/web/api/api.cpp` 会同时把 `get_interface` 和 `create_callback` 改为空实现。因此模板保留 JavaScriptBridge，游戏只通过 SDK 回调交互，平台的 CSP 与沙箱权限保持原样。
- [导出脚本](../Common/Tools/p21-sample.mjs)每 4 MiB 原始 WASM 独立做 Brotli 压缩，生成 `runtime-*.wasmbr`，单块压缩后超过 1 MiB 即停止打包。[浏览器入口](../Client/Samples/moonhop/main.js)提前请求一块，消费方取消或下载失败时一起中止。直接逐小段转交给编译器时，Playwright 跨端口请求拦截偶发 `net::ERR_ABORTED`。最终版在每块读完后才交给 `application/wasm` 编译流，仍按块计量和检查失败请求。P27 保持 gzip 及原生解压流模式。

## 分发与并发

[归档检查](../Server/src/modules/publishing/archive.ts)仅在 P39 允许新后缀。上传时异步校验 Brotli 内容，单块解码后最多 8 MiB，按每块较大值累加后的总量不超过 32 MiB。ZIP 内文件和请求本身的上限继续生效。[资源入口](../Server/src/entries/http.ts)只为实际成功的分块响应附加 `Content-Encoding: br`。部署时应保留编码头，避免代理重复压缩，要求支持 HTTP Brotli 的浏览器及 HTTPS 或本机回环环境。

压缩字节继续按摘要存储。[发布缓存](../Server/src/infrastructure/release-cache.ts)按进程合并同摘要读取，保留上限 16 MiB 和 256 项，单项最多 1 MiB，不同冷读合计最多 32 MiB。常规资源与引擎使用同一预算，超载时返回 503。推荐和社区的相同文件可共享服务端缓存。下架与版本切换仍逐请求检查，授权通过才可命中或返回 304。预览不使用发布缓存，不跨作品共享浏览器存储。

首轮实测中，12 个并发社区分块请求得到 10 次读取和 2 次命中。随后从推荐频道并发请求同一分块 12 次，全部命中。逐块对照解码内容与 ZIP 的本地解码结果。带 ETag 的有效请求返回 304，撤下社区版本后带相同 ETag 重试返回 404。上传无效 Brotli、单块解码后超 8 MiB 均返回 422，解码后总量超 32 MiB 返回 413。

## 自动试跑与推荐

[试跑进程](../Server/deploy/trials.mjs)先使用全新 Chromium 上下文测触控、接管和暂停恢复。常规试跑通过后，P39 在另一个冷上下文中加入下行 5 Mbps、上行 1 Mbps、延迟 140 ms 与 CPU 四倍减速。只对游戏施加网络条件，宿主页先完成装载。沿用游戏 8 秒就绪期限。受限试跑超时的文件统计可能只含已完成的请求，不能拿来判断总首屏大小。

独立进程串行跑两轮，仍每次只领取一项任务。单轮看门狗 24 秒，双轮租约 75 秒，常规单轮保留 45 秒。任务按快照、代次、租约和到期时间校验后入库。第二轮只附摘要，首轮保留请求明细与截图。历史报告仍可查看，受限失败供整改参考。常规试跑失败时跳过受限试跑。

| 常规首屏传输量 | 推荐判断 |
|---|---|
| 不超过 2 MiB | 通过体积项 |
| 超过 2 MiB 且不超过 4 MiB | 给出延迟加载建议，允许送审 |
| 超过 4 MiB | 社区仍可按原流程发布，推荐送审、批准、回滚均返回 409 |
| 缺少当前代次的有效测量 | 重新试跑后再申请推荐 |

[审核事务](../Server/src/modules/publishing/channels.ts)锁定当前试跑记录，并只读取同一代次报告中的字节数。计量包括 SDK 就绪前发起的游戏请求的传输响应体，不含响应头。分块和重复请求同样计入。推荐校验依据服务端测量值，复测后不能沿用旧轮次。创作者和运营通过[共用报告](../Common/WebShared/src/runtime/trial-report.ts)查看常规与受限结果。

## 本机验证

[集成检查](../Server/tests/p30-engine.mjs)使用双实例与独立 PostgreSQL，默认端口 6130–6133 和 16130，可通过 `P30_PORT` 改基础端口。对照包优先取自 `Server/dist-p27/samples/moonhop.zip`，缺失时用 `test-results/p27/samples/moonhop.zip`。轻模板与小型 HTML5 对照包来自 `test-results/p30/samples/`。结果放在 `test-results/p30/checks/`，包含截图和 `trials.json`。加 `--baseline` 时只在 P27 环境重测标准包，数据进入 `test-results/p30/baseline/`。P39 常规回归可通过 `P39_TEST=1` 省去其他套件的受限模拟，本项检查始终显式开启受限模拟。

上述测试为本机 Chromium 触控模拟，不覆盖 iOS、低内存 Android、发热、真机后台切换或公网 CDN。触控接管时间从开始装载计到 SDK 第一次报告 play。单次测量只反映该轮环境，不能推出线上分位数或并发容量。
