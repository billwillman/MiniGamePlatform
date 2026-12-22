# P40–P50 本机集成与验收

2026-12-22 · [开发依据](P40_P50_Roadmap.md) · [目录规范](Directory_Convention.md) · [高并发实测](High_Concurrency.md) · [P39 对照](P29_P39_Integration.md)

运行范围限本机。P40–P48 在同一套开发构建中联调。P49、P50 覆盖模拟通道、独立引擎样例和故障演练。公网发布保持暂缓。没有发送系统通知、创建真实第三方账号或变更线上流量。

[后续增量](P51_Creator_Optimization.md) 沿用本页启动命令，创作者上传标准引擎 Web ZIP 后可自动生成优化草稿。

## 本机入口

安装工作区依赖和 Playwright 的 Chromium、WebKit，沿用项目的 Node 20 与本机 PostgreSQL 工具。在仓库根目录运行 `pnpm run build:p50`，再选择 `pnpm run demo:p50` 打开演示库，或 `pnpm run start:p50` 打开独立开发库。两种模式使用同一组端口，不能同时启动。Windows 长 PATH 可用 `.\Common\Tools\p0.ps1 -Task 'build:p50'` 和同名任务。

- [玩家](http://127.0.0.1:6500/) · [创作者](http://127.0.0.1:6503/) · [运营](http://127.0.0.1:6501/) · [双端模拟](http://127.0.0.1:6500/?deviceLab=1)。6502 提供隔离的作品资源，16500 用于演示数据库。
- [P40 切换与释放](P40_Switch.md) · [P41 联测、P46 媒体、P47 运营](P41_P46_P47_Creator.md) · [P42 账号、P43 好友、P45 离线](P42_P45_Player.md) · [P44 计分、P48 房间](P44_P48_Services.md) · [P50 Unity 样例](P50_Unity.md)。
- [集成验收脚本](../Common/Tools/p50.mjs)通过 `pnpm run test:p50` 运行。`--quick` 只跑功能回归，`--compare` 额外跑 P39 赛车对照。长测、冷启动和压测要串行执行。缺本地引擎对照包时，报告将标明跳过项。可用 `--strict` 额外检查本项目的性能目标。功能测试成功不代表所有性能目标或正式发布条件都已满足。

## 首屏和上传

按 [TapTap Play 官方创作指南的 First screen size](https://play.taptap.com/create/) 对齐推荐体积。首屏低于 3 MiB 为建议区间，达到 3 MiB 至 4 MiB 提醒优化，超过 4 MiB 时可通过常规试跑发布社区版，申请推荐须先精简并复测。缺失或无效的测量不能作为推荐依据。[阈值判断](../Server/src/modules/publishing/trial-quality.mjs)和[边界测试](../Server/tests/p30-quality.test.mjs)按 1 MiB = 1,048,576 字节计算。此前讨论的 2 MiB 不再作为目标。帧率、限速下的时间和连续切换次数是本地测试项。

[试跑](../Server/deploy/trials.mjs)对本项目使用 SDK 的样例按加载开始至 ready 前发起的作品资源请求计量，包括其后才接收完成的响应体。浏览器上报传输字节。ZIP 大小、解压后的 Wasm、运行内存和首屏是四个不同指标。手动启动的第三方游戏和其他平台的审核结果不由本测试代替。

[本机引擎拆包工具](Engine_Parts.md)可处理独立 Wasm、单 Wasm 导出 ZIP、还原分片。适合手动查看体积和核对原文件。通过游戏后台上传不触发这一步。

**作者工作流。** 先导出 Web 版并接入宿主 SDK，再打包上传。平台校验清单、入口、格式、ZIP 和解压大小，试跑并记录体积和截图。P50 当时使用样例脚本预处理。后续 [P51](P51_Creator_Optimization.md) 已对支持的 Unity 和 Godot 导出包启用上传后自动分片与启动适配。以下脚本适配仓库样例，不能直接批量处理任意游戏或源工程。

| 样例 | 工具和结果 |
|---|---|
| Godot 4.6.1《月球接力》 | [专用模板](../Common/Tools/p30-template.py)只保留该 2D 场景依赖的脚本接口、渲染与必要服务，数字用矢量线段绘制。仅修改 `test-results/p40/` 中校验过的临时引擎源码。专用模板不可替换通用导出模板。运行库按 4,930,000 个原始字节分块，独立 Brotli 压缩，加载器最多预取下一块 |
| Unity 2022.3《星环点亮》 | [导出工具](../Common/Tools/p50-unity.mjs)创建隔离的小场景，使用 IL2CPP 体积优化及较高的托管裁剪级别。Wasm 按 4 MiB 原始字节分块，框架 JS 与数据另压缩。点击计分、暂停、恢复和榜单按[专项记录](P50_Unity.md)验收 |

服务器按 `.wasmbr`、`.databr`、`.jsbr` 格式处理压缩资源，每块解码后不超过 8 MiB，解码总量受当前上传额度限制。通过 `Content-Encoding: br` 让浏览器解压。[Unity](../Client/Samples/engines/unity/probe/boot.js)与[Godot](../Client/Samples/moonhop/main.js)启动脚本按顺序拼接为 WebAssembly 响应流。两个样例都要加载全部引擎分片。分片有利于控制单次请求和缓存粒度，实际减量来自压缩与裁剪。关卡按需下载需要源工程支持。

### 重建 Godot 测试包

先按 [P30 环境说明](P30_P31_Engine.md)准备编辑器、工具链及 P39 对照包。用 `python Common/Tools/p30-template.py --orbit --emsdk <EMSDK目录>` 生成独立模板，再依次运行以下命令。

```powershell
node Common/Tools/p21-sample.mjs --p40 --godot
pnpm run build:p50
node Server/tests/p30-engine.mjs --p40
pnpm run build:p50
```

[导出](../Common/Tools/p21-sample.mjs)写到 `test-results/p40/samples/moonhop.zip`。首先构建服务，用临时创作者账号跑上传、Brotli 校验、试跑、发布、缓存、撤版和 10 个独立浏览上下文的冷启动。最后一次构建只会选用与验证摘要匹配的文件。无有效证明时回退到已验证的旧包或可用标准样例。环境变量 `P50_PREVIOUS_GODOT=1` 允许跳过新样例选择。Unity 包按[独立说明](P50_Unity.md)导出和实测，默认不加入演示社区。

### 两个样例的实测

| 冷启动首屏 | 同机对照 | 新包 | 低于 3 MiB | 体积项符合推荐 |
|---|---:|---:|---|---|
| [Godot 传输明细](assets/p50/godot.json) | P39 专用包 3.47 MiB | 2.01 MiB | 是 | 是 |
| [Unity 传输明细](assets/p50/unity.json) | 未压缩资源 8.81 MiB | 2.30 MiB | 是 | 是 |

两者的对照方式不同。Godot 首屏 2,108,139 字节中，Wasm 两片分别传输 999,299 和 1,026,333 字节。Unity 首屏 2,416,175 字节中，两片分别为 1,008,190 和 821,721 字节，数据额外传输 497,062 字节。两款测试项目都没有延迟到 ready 后才下载启动必需的引擎文件。

[Godot 限速 10 轮](assets/p50/cold.json)使用 Chromium 独立上下文，模拟 390×844 触屏，下行 5 Mbps、上行 1 Mbps、延迟 140 ms、CPU 降速 4 倍。记录的是浏览器冷缓存，服务端可复用已缓存文件。最后一轮回归的就绪中位数为 4.775 秒，范围 4.686–4.824 秒。接管回传为 4.943–5.102 秒，从装载开始计时。10 次均验证触控、暂停、恢复及[画面](assets/p50/godot.jpg)中的轨道物体。另一次同机 P39 受限对照就绪耗时 7.772 秒。早期直连调试时出现过 WebGL 上下文丢失、收到 ready 却无画面，所以[验收](../Server/tests/p40-engine.mjs)还检查浏览器合成截图。样例颜色断言专用于该场景，未用作第三方游戏的通用白屏检测。

## 连续切换与持续渲染

[切换记录](assets/p50/switch/results.json)中，两个浏览器各从 51 个独立快照连续切换 50 次。素材来自 5 个样例，覆盖 3 次 Cocos 和 3 次 Godot，活动 iframe 峰值均为 1。Chromium / WebKit 切换中位数分别为 59 / 109 ms，P95 为 2,121 / 2,156 ms。尾部耗时来自 Cocos 启动。Chromium 4 个振荡器均释放，本机 WebKit 无 AudioContext，只能检查静音降级。详情见[返回位置和快速切换](P40_Switch.md)。

[赛车代码](../Client/Samples/webgl/src/rendering/webgl.ts)在 WebGL 2 下将车、拾取物和道路合到同一画布，复用天空纹理，切换尺寸后重建，释放时删除纹理。帧间隔持续升高时下调画布像素预算。保留原有 WebGPU、WebGL 和 Canvas 路径。持续渲染用 `pnpm run test:p40` 执行，不与压测并行。读数来自 Windows 上的 Playwright，不能代替真机。

[持续渲染实测](assets/p50/perf.json)覆盖三次转屏和断网恢复，两个浏览器各采样 66.5 秒。加载和切换测试未与本轮长测同时进行。

| 浏览器 | 约 21 秒竖屏短测 | 持续游玩 | 长测 P95 / P99 帧间隔 | 超过 50 ms 的帧 |
|---|---:|---:|---:|---:|
| Chromium | 60.0 FPS | 59.9 FPS | 17 / 17 ms | 0 |
| WebKit | 24.3 FPS | 35.5 FPS | 36 / 46 ms | 10 |

仅在该赛车 WebGL 2 画布处于低画质且像素密度达到 2 时使用最近邻放大，UI 仍按原始密度绘制。代价是细线边缘可见锯齿。[调整前](assets/p50/perf-before.json) WebKit 同机长测为 29.3 FPS，短测为 26.6 FPS。长测达到了内部 30 FPS 目标，短测反而下降，不能保证各时段稳定达到 30。Chromium 长测比 60 少 0.1 FPS，严格门槛仍未通过。两次运行不足以隔离操作系统和渲染器调度波动。切换专项先完成，最终一次调整只变更了赛车的低画质采样。

[WebKit 竖屏](assets/p50/webkit.png) · [WebKit 横屏](assets/p50/webkit-landscape.png) · [Chromium](assets/p50/chromium.png) · [本机社区游戏](assets/p50/community.png)

## P49 双端联调

[接口与本地实现](../Common/WebShared/src/runtime/device-bridge.ts)只供宿主联调。用同一浏览器两个可见页面打开[设备联调页](http://127.0.0.1:6500/?deviceLab=1)，允许模拟连接，选择同一通道，填入相同六位码，双方分别配对并确认后发送动作。真实浏览器若切标签会将页面隐藏，应将两个窗口并排显示。

模拟蓝牙和局域网用同源 BroadcastChannel 分开传输，六位码只用于匹配本地会话。限制动作、包长、序号与发送频率，等待 60 秒或连接 5 分钟后失效。页面隐藏断开。上新、好友、对局按分类选择，最近 128 个事件去重。切换模拟账号、撤回权限或离页均清理状态。未接原生蓝牙、局域网发现或系统推送。联调页不读取正式账号资料。

[用例](../Server/tests/p49-native.mjs)复核了拒绝授权、双端确认、收到动作、好友消息去重与退订、切换账号及模拟后台断开。手机布局验证包含 320×568 和 844×390。见[记录](assets/p50/devices.json)、[竖屏](assets/p50/devices-portrait.png)、[横屏](assets/p50/devices-landscape.png)。

## P50 发布前核对

1. 按本页复测并核对[容量与切流](High_Concurrency.md)。确认目标版本、迁移兼容性、上一份可用制品和数据恢复演练。先用独立环境演练失败，观察候选实例下线、存档修订号、重复账务、房间结算和消息队列积压。
2. 本机只模拟 0%、1%、5%、10% 再回到 0% 的路由分配。每步要求两稳定实例都有响应，错误数为零，P95 ≤250 ms、P99 ≤500 ms。任一约束失败应将候选流量归零，保留现场并核对写入。分流回退不会自动回滚数据库。
3. 正式放量还缺真实地区和用户负载、云和域名、真机长测、平台签名、登录和推送凭据、内容与留存决策、跨机故障与监控告警确认。暂不开放第三方自定义裁判执行，不从本机结果外推线上并发人数。
