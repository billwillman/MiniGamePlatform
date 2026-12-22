# P10 设备验收、容量与上线评审

[技术路线](README.md) · [目录规范](Directory_Convention.md) · [高并发报告](High_Concurrency.md#p10-持续负载突发负载与回退) · [P9 预发布与恢复](P9_Staging.md) · [可展开的验收报告](assets/p10/report.html)

2026-12-21，本机构建通过验收，**线上放量暂缓**。P10 是 P0 至 P10 的最后一个计划阶段。已跑通本机三进程、实际 PostgreSQL、分阶段混合负载、候选进程退出和跨进程存档核对。手机结果来自 Chromium 和 WebKit 模拟。Android 和 iOS 实机、云端服务、异地恢复以及真实小流量尚待验证。

[P20 集成版本](P20_Wishes_Release.md)复用本页的设备、容量和外部验收要求，另查平台联调、许愿和语言切换。P20 使用独立的 `P20_FIELD_DIR` 和 [P20 报告](assets/p20/report.html)，按构建分别验收。[P19 双人联机集成版](P19_Multiplayer.md)另加房间与事件流专项，使用独立的 `P19_FIELD_DIR`。

当前集成版用 [P28 复核入口](P28_Release.md)和独立的 `P28_FIELD_DIR`。各阶段外部记录不混用。

## 一、启动与复测

在工程根目录运行，依赖 [P9 的 PostgreSQL 17 工具](P9_Staging.md#本机运行)和 Playwright。已有环境可跳过安装。

```powershell
Set-Location -LiteralPath C:\MiniGamePlatform
.\Common\Tools\p0.ps1 install
.\Common\Tools\p9-postgres.ps1
pnpm.cmd exec playwright install chromium webkit
.\Common\Tools\p0.ps1 build:p10
.\Common\Tools\p0.ps1 test:p10
.\Common\Tools\p0.ps1 start:p10
```

| 命令 | 作用 |
|---|---|
| `pnpm p10` | 构建后启动独立 P10 环境 |
| `pnpm test:p10` | 运行 Worker 分流模拟、三进程压测、故障恢复、两套触控测试和评审 |
| `pnpm mobile:p10` | 单独运行手机模拟，更新截图和 mobile.json |
| `pnpm load:p10` | 单独跑 300 秒持续负载，另有 5 秒预热和 10 秒突发。可用 `P10_SECONDS` 设置 10 至 3600 秒 |
| `pnpm review:p10` | 复核当前构建的已有结果，生成 review.json 和可离线打开的 report.html |
| `pnpm probe:p10` | 对已启动的 P10 入口探测浏览器渲染与降级 |

[玩家端](http://127.0.0.1:5300/?game=webgl)和[运营后台](http://127.0.0.1:5301/)沿用 P9 的服务与界面。游戏资源端口为 5302。默认 `P10_PORT=5300`，三组内部端口为 5400–5408，`P10_PG_PORT=55600`。`P10_DATA` 默认指向 `%LOCALAPPDATA%\MiniGamePlatform\P10`。开发信箱和 operator.key 位于此目录。服务仅绑定回环。不要把管理端映射到测试手机。

[验收脚本](../Common/Tools/p10.mjs)自行建立一次性数据库和资源目录，占用 5320–5322、5420–5428、55601。测试不访问公网和日常 P10 数据。各命令复用该组测试端口，按顺序运行。最新结果在 `test-results/p10/`，文档中的 [容量数据](assets/p10/capacity.json)、[设备样本](assets/p10/mobile.json) 和 [评审结果](assets/p10/review.json) 为本次留档。

## 二、手机验收

从[设备验收入口](http://127.0.0.1:5300/?game=webgl&qa=1)进入，点击开始游戏，右侧会显示验收按钮。按钮仅在 `qa=1` 下加载。打开面板会暂停当前游戏，关闭后继续。每次切换游戏都会开始新的样本。切换之前可导出 JSON。仅面板导出到本地，无后台自动上传。旧 SDK 没有帧消息时显示待采样，需要发布包含当前 SDK 的新快照才有实际帧数据。

| 指标 | 采样口径 |
|---|---|
| 演示就绪 | 从本次进入游戏开始，到宿主收到演示就绪消息 |
| 接管到首帧 | 普通游玩点击到宿主收到首个游玩状态消息，包含等待存档和消息调度 |
| FPS、帧间隔 | 游戏 SDK 绘制循环的原始帧时间戳差值，跳过演示和暂停。按约一秒或最多 240 个间隔批量发送，宿主使用定长直方图。P95/P99 向上取整，超过 1000 ms 的间隔记入最后一档 |
| 超过 50 ms | 游玩采样中超过 50 ms 的帧间隔次数 |
| 宿主 JS 堆峰值 | 浏览器可提供时随帧样本读取，不含完整的系统进程、原生图形和 GPU 内存。不可用时保留 null |
| 断网、后台、屏幕尺寸 | 当前游戏观察到的离线与隐藏事件，最多保留 16 种视口尺寸 |

帧率反映绘制回调节奏，无法单独证明硬件呈现帧率或端到端触控延迟。游戏通过现有会话通道报告，数值仅供排查，不参与挑战榜、积分、授权或自动放量。

### 手机模拟结果

Chromium 和 WebKit 都测试了普通入口、DPR 2、目录延迟 180 ms、触控接管、面板暂停、旋转、JSON 导出、断网恢复及缩至 320 像素宽。转屏重连后原 iframe 保持挂载。两次演示均采用 WebGL 2，样本时长约 1 秒，仅用于核对采集和显示链路。

| 浏览器 | 演示就绪 | 接管到首帧 | 帧间隔 P99 | 截图 |
|---|---:|---:|---:|---|
| Chromium 145 | 215 ms | 33.1 ms | 17 ms | [360 × 780](assets/p10/chromium-portrait.png) · [780 × 360](assets/p10/chromium-landscape.png) |
| WebKit 26 | 293 ms | 46 ms | 46 ms | [390 × 844](assets/p10/webkit-portrait.png) · [844 × 390](assets/p10/webkit-landscape.png) |

WebKit 模拟中帧间隔更长。真机优先复测相同赛道、同一快照和渲染后端，记录持续负载、发热与降级情况。图形探测中 Chrome、Edge 均从 WebGPU 逐级降到 Canvas 2D，Chromium 无 WebGPU 适配器，从 WebGL 2 开始，三者各开局一次。

### 真机操作与取证

- Android 可以通过已授权的 USB 调试设备使用 [映射脚本](../Common/Tools/p10-android.ps1)。启动 P10 后执行 `.\Common\Tools\p10-android.ps1`。多设备时加 `-Device` 和设备序号。脚本映射玩家与游戏两个端口，不开启系统调试权限。手机用 Chrome 打开输出的回环 URL。结束后可加 `-Disconnect` 解除这两个端口的同名映射，若已有其他用途的映射需保留，请勿执行解除。
- iOS 使用已配置好的 HTTPS 预发布玩家域，在 Safari 打开 `/?game=webgl&qa=1`。需要发布与测试报告内 snapshot 一致的 webgl 包。手机的 127.0.0.1 不能直接访问电脑。
- 两个平台分别记录设备型号、系统和浏览器版本、网络和渲染后端。实际游玩至少 60 秒，覆盖横竖屏、刘海安全区、软键盘、切后台与恢复、弱网切换、声音恢复、云存档冲突和图形降级。系统级工具另测进程峰值内存。记录温升与帧时间变化，检查重复开局、丢档和点击偏移。

## 三、灰度与回退

[路由规则](../Server/deploy/rollout.mjs)只对玩家域指定 GET 读接口生效，包含身份、最近游玩、个人战绩、榜单、社区和存档读取。写入、推荐游标、管理操作、预览和游戏静态文件仍走稳定路径。分组 Cookie 只作流量偏好，不能授予权限。云端 Worker 清除来访请求的自定义路由头后再作判断。

- 默认比例为 0。仅接受 0 到 10 的整数百分比，无效值回到 0。本机设置 `P10_CANARY_PERCENT` 后启动。两个稳定进程、一个候选进程使用同一份程序和共享数据库，用于演练分流与失败路径。
- 真实预发布用 [Worker 变量](../Server/deploy/wrangler.toml)中的 PLAYER_HOST 和 CANARY_PERCENT，以及[反向代理模板](../Server/deploy/Caddyfile)中的 origin-c。仅允许可信入口到达源站。先部署兼容共享表结构的候选版本，核对域名、健康检查、资源与连接预算。P9 旧版双实例部署可保持比例为 0。
- 本机用每档 100 个固定桶交错测试 0%、1%、5%、10%、0%，实际命中数为 0、1、5、10、0。真实用户的短窗口占比会波动。回退演练退出候选实例，再退出一个稳定实例，读出原存档，重启后复查没有自动恢复灰度。
- 本机候选连接失败或 5xx 时关闭本进程灰度，只有无请求体的安全读取可改投稳定实例。云端依靠代理主动健康检查选用稳定副本，全局停止需把 Worker 比例调回 0 并确认请求分布。不可假设本机的自动熔断状态会跨边缘节点同步。
- 正式小流量前确定目标地区、峰值请求模型、允许的延迟和错误预算。分阶段对照候选与稳定组。出现串号、丢档、重复结算、下架版本重新分发或超预算时停止扩大，回到 0%，保留日志并按 [P9 恢复手册](P9_Staging.md#回滚和备份恢复)对账。当前没有执行任何公网流量切换。

## 四、评审判定

[本地预算](../Server/deploy/p10-policy.json)是本次设置的回归基线。默认要求 24 路持续至少 60 秒、48 路突发、每个接口每阶段 P95 不超过 250 ms、P99 不超过 500 ms、请求错误为零。监控采样、跨实例对账、灰度与故障测试、Chromium 和 WebKit 缺一不可。测试文件记录构建摘要，缺失、未完成、构建不同或超过 24 小时时本地评审失败。重新构建后应重新测试。

将两台实机导出的文件命名为 `android.json`、`ios.json`，与按[模板](../Server/deploy/p10-field.example.json)填写的 `field.json` 一并放在私有目录。buildId 使用同次评审 JSON 的值。填写实机型号、实机确认、进程峰值内存和四类外部演练的证据编号。设置 `P10_FIELD_DIR` 指向该目录，再运行 `pnpm review:p10`。不要写入令牌、密钥、邮件内容和真实账号。

[评审程序](../Common/Tools/p10-review.mjs)检查材料完整性和本机测试结果。命令退出码反映本地回归，发布流程还必须读取 `review.json` 的 release 字段。HOLD 表示暂缓，材料齐全时仅进入 REVIEW_REQUIRED 人工评审。实机材料由操作人员确认真实性，脚本不会自动部署、修改公网灰度比例或批准上线。
