# P2 账号、续玩与运营

[技术路线](README.md) · [目录规范](Directory_Convention.md) · [P1 网页发布](P1_Web_Publishing.md) · [高并发设计与容量验收](High_Concurrency.md)

P2 在网页发布流程上接入游客与登录玩家、自动存档、互动、推荐、运营数据和评论审核。玩家端与后台仍独立构建。三个内置样例已接入进度协议。当前服务只监听运行电脑的回环地址，适合本机开发和验收。

下一阶段见 [P3 连续切换与资源分发](P3_Preload_Delivery.md)。P3 复用这些业务模块，并使用独立端口、数据和运营凭据。两阶段的自动化测试都使用 5230–5232，按顺序执行。

## 启动与访问

在项目根目录使用 Node.js 20.18 或更高版本，工作区声明 pnpm 10.32.1。首次安装依赖后启动，已有依赖可跳过安装。

```powershell
Set-Location -LiteralPath C:\MiniGamePlatform
.\Common\Tools\p0.ps1 install
.\Common\Tools\p0.ps1 p2
```

也可用 `pnpm p2` 构建并运行。`pnpm build:p2` 执行类型检查和构建，`pnpm start:p2` 直接启动已有产物。停止前台服务可以按 Ctrl+C。同一数据目录仅允许一个进程运行。

| 入口 | 用法 |
|---|---|
| [玩家端](http://127.0.0.1:5190/) | 直接浏览和接管游戏，也可[打开落日飞行](http://127.0.0.1:5190/?game=canvas-2d)测试自动存档 |
| [运营后台](http://127.0.0.1:5191/) | 点击“解锁管理”，选择 `%LOCALAPPDATA%\MiniGamePlatform\P2\operator.key`，再进入运营数据或评论审核 |
| `127.0.0.1:5192` | 游戏资源和隔离预览来源，根路径没有独立首页 |

P2 首次启动会在 `%LOCALAPPDATA%\MiniGamePlatform\P2` 建立独立的 PGlite 数据库、文件目录和运营凭据，导入三个样例。后续启动沿用已有数据。P1 仍使用 5180–5182，两个环境之间不会自动迁移发布记录。`P2_PORT` 指定连续三个端口的起点，`P2_DATA` 指定独立数据目录。若自定义目录，验证码从该目录的 `mail` 子目录读取，页面复制的路径按 Windows 默认目录生成。

## 操作与验收

1. 游客可以直接游玩，收藏保存在当前浏览器。点击玩家端右上角登录按钮，输入测试地址如 `demo@example.test`，选择“获取验证码”。点击“复制文件路径”，粘贴到 Windows 文件资源管理器地址栏，打开对应文本文件，输入六位验证码并选择“登录并同步”。
2. 在“落日飞行”中接管并操作，退出本局，确认按钮变为“继续游戏”。打开另一个浏览器或独立浏览器配置，用同一邮箱重新获取验证码登录，查看存档及收藏。游客收藏和账号收藏各自保存。
3. 在两个浏览器分别接管同一进度。第一端先退出并完成同步，第二端再退出应提示冲突。打开账号选择“重新读取存档”，确认较新的数据保留。退出登录后，本端会话失效。
4. 登录后点赞、评论并举报。评论长度 1–280 个字符，玩家端只取最近 50 条可见评论。同一账号对同一条评论的举报只计一次。后台可审核最多 100 条评论、隐藏或恢复评论。
5. 在后台给某款游戏设置“推荐置顶”，重新打开玩家首页检查顺序。进入“运营数据”核对曝光、接管、游玩时长、划走、完局、加载失败、点赞和收藏。切换卡片或短暂打开评论弹窗，核对暂停期间没有累计游玩时长。

**开发信箱只写本机文件**，不发送邮件，也无法证明邮箱归属。验证码五分钟内有效，最多尝试五次，成功后只能消费一次。待使用的同一邮箱验证码间隔 30 秒才能重新申请。会话有效期七天，宿主通过 HttpOnly Cookie 调用玩家接口。正式部署前需接入真实投递、集中限速和线上身份管理。

## 进度与统计规则

- [游戏 SDK](../Common/GameSdk/src/index.ts) 的可选 `progress` 提供 `begin(saved?)`、`checkpoint()` 和可选 `finished()`。检查点为 JSON 对象字符串，上限 16 KiB。旧游戏仍可游玩，未声明该能力时不上传存档。游戏版本升级时，开发者需自行兼容旧存档格式。
- [玩家宿主](../Client/Player/src/bridge/progress.ts) 管理当前账号、游戏、版本和本局标识。SDK 约每半秒或分数改变时发送检查点给宿主。正常游玩时宿主每五秒检查一次新进度，暂停、退出与换卡也会尝试提交。关闭页面时只能尽力同步，暂未提供离线重放。
- [服务端](../Server/src/modules/saves/progress.ts) 校验账号、在架快照和未结束的游玩记录。自动槽位为 `auto`，写入需携带当前修订号。首写从 0 前进到 1，后续逐次递增。冲突返回 409 并停止旧局写入。读档失败时本局停止上传，避免空数据覆盖已有进度。
- 飞行和赛车样例恢复运动状态与成绩。节拍样例恢复节拍与命中进度，完成 32 拍后清空续玩内容并推进修订号。手动退出不计完局。演示和后台预览不写玩家存档。
- 一张卡片在前台演示或游玩累计一秒后计一次有效曝光。接管后才开始统计游玩时长。后台汇总当前在架游戏。接管标识来自宿主状态，不能用作反作弊证明。
- [推荐](../Server/src/modules/feed/recommend.ts) 优先置顶，降低已登录账号近 24 小时玩过的游戏排序，结合新作轮换与最近七个 UTC 自然日的游玩量。候选最多 200 个，每页最多 50 个，游标五分钟有效。当前玩家端先排列首批推荐，其余沿用公开目录顺序，推荐失败回退到公开目录。

## 代码与接口归属

| 位置 | 内容 |
|---|---|
| [玩家交互](../Client/Player/src/features/community.ts) 和 [玩家请求](../Client/Player/src/features/player-api.ts) | 登录、个人状态、互动与请求失败提示 |
| [后台运营](../Admin/src/features/operations.ts) | 在架游戏数据、置顶、审核 |
| [玩家 API 契约](../Common/Contracts/src/api/v1/player.ts) 和 [消息协议](../Common/Contracts/src/bridge/v1/messages.ts) | 共享字段和校验规则 |
| [服务端路由](../Server/src/entries/player.ts) | 玩家接口前缀 `/api/v1/player`，运营接口前缀 `/api/v1/admin/operations` |
| [账号和业务表](../Server/db/migrations/0002-player.sql) 与 [并发相关表与索引](../Server/db/migrations/0003-traffic.sql) | 账号、存档、互动、游玩记录、验证码、分页、热点分片计数 |

玩家登录与身份接口为 `POST /code`、`POST /login`、`POST /logout`、`GET /me`。推荐使用 `GET /feed`。游戏内接口在 `/games/:game` 下提供 `community`、`reactions`、`comments`、`comments/:id/report`、`saves/:slot`、`events` 和 `runs`，游玩时间更新使用 `POST /runs/:id`。运营使用 `GET /overview`、`POST /comments/:id`、`POST /pins/:game`。P2 通过玩家目录的 `playerApi` 和后台响应头 `X-FlipPlay-Api` 声明能力版本 2。

## 手机端验收

在 Chromium 触控模拟下检查 320×568、375×812、390×844、430×932 及其横屏，共八个视口。检查账号、互动、收藏、游玩、游戏库和声音按钮的可见性与触控位置，打开并关闭评论弹窗。另用窄屏测试登录、跨浏览器续玩、举报、审核和置顶。下列截图来自隔离测试数据。

[手机玩家页](assets/p2/phone-player.png) · [横屏评论](assets/p2/landscape-comments.png) · [手机运营数据](assets/p2/phone-operations.png) · [手机评论审核](assets/p2/phone-review.png)

尚需在实际 iOS 和 Android 浏览器上验收软键盘、刘海安全区、系统回收、后台恢复和弱网。当前回环地址无法供另一台手机直接访问。

## 测试与高并发验收

首次执行浏览器测试可先使用 `.\Common\Tools\p0.ps1 browsers` 安装 Chromium。运行 `pnpm build:p2` 后执行 `pnpm test:p2`，或用 PowerShell 脚本依次执行 `build:p2` 和 `test:p2`。测试使用临时数据目录和 5230–5232 端口，与 P1 测试错开执行。

本机 P2 套件 13 项通过，覆盖发布链路、[手机交互和跨浏览器续玩](../Client/Player/tests/integration/account.spec.ts)、[账号与运营](../Server/tests/player.spec.ts) 和 [并发正确性](../Server/tests/concurrency.spec.ts)。P0、P1 独立回归分别通过 9 项和 5 项。各套件存在重复覆盖，不能直接相加。

高并发纳入每次架构评审。当前已实现入口分组、过载拒绝、同槽修订冲突保护、重复事件去重、数据库游标和增量统计。单机样本、扩容条件、热点与冷缓存压测、跨实例验证及停止放量条件统一记录在 [高并发设计与容量验收](High_Concurrency.md)。生产容量仍待目标环境实测。
