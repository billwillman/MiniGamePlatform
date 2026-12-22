# 创作者上传后的引擎优化

[创作者中心](http://127.0.0.1:6503/) · [目录规范](Directory_Convention.md) · [手动工具](Engine_Parts.md) · [容量与恢复](High_Concurrency.md)

## 创作者怎么用

先在玩家站的个人主页申请成为创作者。管理员批准后再登录创作者中心。

1. 从 Unity 导出 WebGL 或从 Godot 导出 Web。使用单个、未预压缩的 Wasm 和标准网页模板。将完整 Web 导出目录压成 ZIP，保留文件间的相对路径，可带一层顶级目录。无需先运行拆包工具。
2. 在「我的作品 → 上传 ZIP」选择文件并校验。上传成功后可以离开页面。私有原包保持原字节，原版草稿使用通过平台校验的启动页。版本记录显示等候试跑、拆分压缩、验证、完成或失败。
3. 点击「查看优化草稿」看分片数及首屏传输量，分别预览原版和优化版。只有作者主动发布才会改变线上指针。发布优化版后仍可以在原版记录中下载 ZIP。失败时可根据试跑报告修正后重传，或对最新原版点击「重新优化」。
4. 已经接入平台的自定义页面继续使用包内 `game.json`、`cover.png`、`index.html` 和外部脚本。无清单的标准模板会按账号、引擎、导出文件基名和页面标题生成作品 ID，自动选取图标或占位封面。保持基名和标题可持续上传同一作品。正式发布前请核对封面、标题和作品资料。

### 输入边界

| 导出包 | 识别与处理 |
| --- | --- |
| Unity | 同基名的 `.wasm`、`.loader.js`、`.framework.js`、`.data`，标准页包含 `createUnityInstance` |
| Godot | 同基名的 `.wasm`、`.js`、`.pck`，标准页包含 `GODOT_CONFIG`。入口可为导出名加 `.html` |
| 平台包 | 自定义入口保留，优化版追加受路径限制的本地加载脚本。已有 `.wasmbr` 的成品跳过。兼容项目旧版 Unity `part-N.bin`，保留原路径做传输压缩 |

标准网页启动页由平台在草稿中适配，原 ZIP 中的文件不改写。标准页会加载平台 JS 桥，游戏仍需接入 [Unity 适配器](../Client/Samples/engines/unity/) 或 [Godot 示例](../Client/Samples/moonhop/)。平台不会代替游戏报告就绪。自定义模板若依赖特殊初始化参数应随包提供自己的平台入口。此流程不编译源码、不裁剪引擎，也不从 `.data` 或 `.pck` 猜测可延迟加载的关卡。

沿用平台路径规则和 ZIP 校验，包含启动页的文件总数不超过 500，常规与扩展额度分别为 32、64 MiB，识别到的单个 Wasm 放宽到 32 MiB，其他单文件仍限 8 MiB。多模块、线程模板、`.unityweb`、预压缩 `.br` 或 `.gz` 不在标准自动导入范围内。无效 ZIP、越权或超限会在入库前拒绝。保留原包适用于已通过上传校验的引擎版本。

## 实现与故障恢复

- [上传校验](../Server/src/modules/publishing/archive.ts) 和 [模板识别](../Server/src/modules/publishing/engine-import.ts) 不执行包内代码。原包按 SHA-256 存在私有 uploads 中。下载需要当前作品的作者权限，返回前复核内容。相同原包重传复用原版号。
- [数据库迁移](../Server/db/migrations/0026-optimization.sql) 将原版和任务放在同一个事务中。先由现有试跑服务测原版，再由 [独立进程](../Server/deploy/optimization.mjs) 领取任务。每个优化进程串行处理，多个进程通过 `SKIP LOCKED` 分工。任务租约 4 分钟，异常可重新领取，服务故障至多尝试三次。过期结果不能提交。
- [打包逻辑](../Server/deploy/engine-package.mjs) 复用 [通用拆包器](../Common/Tools/engine-parts.mjs)，按引擎、算法版本和模块摘要复用分片。每片压缩后不超过 1 MiB，压缩后解码回读。引擎按序读取并交给浏览器流式编译。JS、数据包仅在压缩有收益时使用 Brotli，保留 URL、解码后字节与 MIME。反向代理应透传 `Content-Encoding: br`，禁止二次压缩。
- 候选仅凭限时预览令牌可访问。启动、触控、恢复、截图、分片请求、总文件体积和首屏传输量均有检查。首屏统计冷启动到就绪前所发请求的响应体，包含引擎文件，不是 ZIP 文件的大小。开启受限网络复测时，原版能通过的网络条件下优化版也必须通过。
- 试跑成功后在事务里锁定作品并校验版本、租约、试跑代次和作者状态，再写入新草稿及试跑报告。原版、推荐、社区、待审指针均保持原状。压缩失败、体积无收益、验证未通过或作者已上传更新版本均不会覆盖原版。

## 双引擎实包验收

2026-12-22 在本机用两套已接入 SDK 的真实导出目录重新打 ZIP。Unity 由 360 px 宽的触控浏览器从创作者页上传，Godot 通过相同的作者接口上传。没有使用预先优化的 ZIP。下表为完整一轮冷启动记录，每项为单次观测。浏览器为桌面 Chromium 的 390 × 844 触控模拟。

| 实包 | 原版首屏 | 优化版首屏 | 传输降幅 | 原版与优化版普通网络就绪 | 受限网络优化版就绪 |
| --- | ---: | ---: | ---: | --- | ---: |
| Unity 2022.3 · StarProbe | 8.81 MiB | 2.32 MiB | 73.6% | 2.439 s → 2.382 s | 7.269 s |
| Godot 4.6.1 · Moonhop | 9.22 MiB | 2.01 MiB | 78.2% | 0.505 s → 0.529 s | 5.073 s |

受限网络模拟下行 5 Mbps、上行 1 Mbps、延迟 140 ms、CPU 4 倍降速。两个原版在 9.3 秒就绪等待窗口内均未就绪，未把超时前的部分传输量当作首屏。两个优化版均通过触控和恢复。普通网络下 Godot 单次就绪慢了 24 ms，数据支持传输量下降，无法证明每次启动都加速。

- 两个引擎各生成 2 个分片，最大压缩分片 1,026,333 B。将隔离测试库中的优化版发布到社区，验证启动、连续三次触控、横竖屏切换和分片解码重组。两份 Wasm 均与源文件逐字节一致。
- 故意在 Unity 原版加入同名启动脚本冲突。原版试跑通过，自动优化失败，未生成额外版本，社区仍指向此前已发布的优化版。作者取回的 ZIP 逐字节相同，非作者下载被拒绝。两个并发重试分别返回 200、409，任务结束后无候选预览令牌。
- 真实双节点上同一 ZIP 同时重传 12 次，4 次返回 200，8 次返回 503 和 1 秒重试提示，等待后重传返回 200。数据库仅保留 1 个任务、原版和优化版各 1 份。此测试验证限流与幂等，未测生产容量。
- 旧版 Unity 手工分片包和原始分块包均通过回归试跑，旧版成就与进度仍可写入。

[完整数据](assets/p51/results.json) · [上传](assets/p51/mobile-upload.png) · [原包保留与重试](assets/p51/mobile-retry.png) · [320 px](assets/p51/result-320.png) · [390 px](assets/p51/result-390.png) · [844 px](assets/p51/result-844.png) · [1280 px](assets/p51/result-1280.png)

| 画面 | 原版试跑 | 优化版试跑 | 触控后 | 旋转后 |
| --- | --- | --- | --- | --- |
| Unity | [原版](assets/p51/unity-1.jpg) | [优化版](assets/p51/unity-2.jpg) | [竖屏](assets/p51/unity-play.png) | [横屏](assets/p51/unity-landscape.png) |
| Godot | [原版](assets/p51/godot-1.jpg) | [优化版](assets/p51/godot-2.jpg) | [竖屏](assets/p51/godot-play.png) | [横屏](assets/p51/godot-landscape.png) |

## 构建与复测

本机复用 P50 启动配置，`pnpm run build:p50` 后执行 `pnpm run start:p50` 或 `pnpm run demo:p50`。新迁移和工作进程随本机启动，演示模式关闭受限网络复测。两种模式共用端口。使用 `pnpm run test:optimizer` 验证常规网络，或在项目根目录执行以下完整验收。

```powershell
pnpm run build:p50
node Server/tests/p51-optimizer.mjs --constrained
```

[实包测试](../Server/tests/p51-optimizer.mjs) 使用 `test-results/p50/unity/last.txt` 指向的 Star 和 `test-results/p40/godot`，也可用 `P51_UNITY`、`P51_GODOT` 指向这两套样例的 Web 导出目录。测试使用临时 PostgreSQL 和双节点，端口与 P50 引擎测试互斥。首屏报告、ZIP 和截图输出至 `test-results/p51/`。缺真实导出时测试失败，不用占位 Wasm 替代。

容器部署使用[四站部署手册](P52_Deployment.md)，`optimizer` 独立运行普通试跑与上传优化，HTTP 副本无需安装 Chromium。生产 Chromium 使用非 root 用户和沙箱，预览依赖创作者及作品站点的 HTTPS 连通性。

直接用 Node 独立部署先完成数据库迁移，使用相同构建及配套 Node 依赖、Playwright Chromium、四个 HTTPS 站点地址、PostgreSQL 和私有 R2 绑定。配置 `P9_DATABASE_URL`、`P9_{PLAYER,ADMIN,GAME,CREATOR}_ORIGIN`、`P9_R2_{ACCOUNT,BUCKET,ACCESS_KEY,SECRET_KEY}`，运行 `pnpm run worker:optimizer`。该入口同时消费普通试跑与优化队列，应作为有进程监管、资源和网络隔离的独立服务部署。此轮仅在本机验证，本机测试未启用公网 R2。
