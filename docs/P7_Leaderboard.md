# P7 限时挑战榜

[技术路线](README.md) · [目录规范](Directory_Convention.md) · [P6 最近玩过](P6_Recent_Play.md) · [高并发设计与容量验收](High_Concurrency.md) · [P8 战绩与成就](P8_Career.md)

打开[霓虹疾驰](http://127.0.0.1:5270/?game=webgl)，点击画面顶部的**挑战榜**。游客可以看榜和练习。登录后点击“开始挑战”，每局从 0 分开始，倒计时结束后提交一次成绩。画面右下角或桌面操作区可以放弃本局。普通的“开始游戏”和“继续游戏”仍按原规则游玩。

## 本机启动

```powershell
Set-Location -LiteralPath C:\MiniGamePlatform
.\Common\Tools\p0.ps1 p7
```

首次使用工作区可先执行 `.\Common\Tools\p0.ps1 install`。`pnpm p7` 负责构建和启动，`pnpm build:p7` 会先做类型检查，`pnpm start:p7` 读取已构建产物。停止前台进程使用 Ctrl+C。

| 服务 | 本机入口 |
|---|---|
| 玩家端 | [打开游戏库](http://127.0.0.1:5270/) |
| 运营后台 | [版本管理](http://127.0.0.1:5271/)，使用 `%LOCALAPPDATA%\MiniGamePlatform\P7\operator.key` 解锁 |
| 独立游戏域 | `127.0.0.1:5272`，提供游戏文件与隔离预览 |

服务只监听本机。`P7_PORT` 指定连续三个端口的起点，`P7_DATA` 指定私有数据目录。默认使用 `%LOCALAPPDATA%\MiniGamePlatform\P7`。验证码写入该目录下的 `mail`，页面会提示文件名。首次启动初始化三款样例。P6 账号、存档和已发布包留在 P6 数据目录。两个进程不能同时打开同一份本地数据库。

## 挑战规则

| 游戏 | 有效游戏时间 | 分数上限 | 玩法 |
|---|---:|---:|---|
| [落日飞行](http://127.0.0.1:5270/?game=canvas-2d) | 20 秒 | 9 | 按住上升，松开下降，穿过光环 |
| [霓虹疾驰](http://127.0.0.1:5270/?game=webgl) | 20 秒 | 12 | 点击左侧或右侧变道，收集晶体 |
| [节拍脉冲](http://127.0.0.1:5270/?game=rhythm) | 19.35 秒 | 32 | 光点进入判定圈时点击，每拍最多得 1 分 |

- 每个发布快照单独排名，每个账号只保留一条最高分。同分时先达到该分数的玩家靠前，再用内部账号标识保证排序稳定。榜单展示前 20 名，榜外登录玩家仍能看到个人最佳。公开字段仅含展示名和分数，`mine` 由服务器按请求账号生成。
- 普通游玩、演示、预热与后台预览都不会发起挑战。挑战独立于普通局记录、云存档、最近玩过和普通完局统计。游客练习只在本页结算，登录后需要重新挑战。
- 倒计时跟随 SDK 的游戏进度。暂停、页面隐藏时停止推进，每次绘制最多推进 60 毫秒。低帧率下实际经过的时间可能更长。登录挑战从服务器开局起有效 30 分钟，包含暂停时间。
- 网络中断后可以点击“重试提交”。同局同分重试只会确认已收到的结果。当前页面关闭榜单后再打开同一游戏仍可重试待确认成绩，切换游戏、刷新或关闭页面后不保留待提交数据。
- 后台审核显示挑战时长与分数上限。发布新快照得到新榜，回滚恢复原榜。下架期间停止读榜、开局和结算。玩家遇到版本变化提示时需要刷新页面。

## 新游戏接入

在 ZIP 根目录的 `game.json` 中加入可选字段，其他必填字段见 [P1 发布规范](P1_Web_Publishing.md)。以下示例对应[霓虹疾驰清单](../Client/Samples/webgl/game.json)。

```json
{
  "challenge": { "durationMs": 20000, "maxScore": 12 }
}
```

`durationMs` 取 5000 至 180000 的整数，`maxScore` 取 1 至 2147483647 的整数。游戏通过 `reset()` 重置玩法状态，`draw()` 返回当前非负整数分数。发布前检查本关实际可得最高分和暂停恢复行为。已发布快照不会随源码改动自动更新，更新 SDK 或清单后需要重新构建并发布游戏包。

[玩家端](../Client/Player/src/features/challenge.ts) 仅在平台目录声明 `challenge: 1`、清单声明规则并且游戏握手支持限时模式时显示入口。[宿主](../Common/WebShared/src/runtime/game-session.ts) 通过新局消息传入 `challengeMs`，禁止附带旧存档。[游戏 SDK](../Common/GameSdk/src/index.ts) 按倒计时整秒变化和结束发送消息。消息只在当前会话、对应局号和挑战模式下生效。服务器签发的挑战号由宿主持有，游戏只接触独立的消息局号。参见[消息校验](../Common/Contracts/src/bridge/v1/messages.ts)。

## 接口与并发

请求路径以 `/api/v1/player/leaderboards/{game}` 开头。身份沿用玩家会话，`X-Player` 用于检查页面与服务端的账号是否一致。写请求使用 JSON。

| 请求 | 输入 | 结果 |
|---|---|---|
| `GET ?snapshot=…` | 当前版本快照 | `version`、`entries` 与 `best`，游客的 `best` 为 `null` |
| `POST /start` | `snapshot` | 返回本局 `attempt`，需要登录 |
| `POST /finish` | `snapshot`、`attempt`、`score` | 成功返回 `{"ok":true}`。重试要使用相同参数 |

[服务端](../Server/src/modules/leaderboard/challenge.ts) 校验账号、当前上架版本、局号、有效期和分数范围。提前超过 100 毫秒结算会被拒绝。局记录与个人最佳通过同一事务写入。相同局号更换成绩返回 409，其他账号的局号返回 404。每个账号 1 秒内重复开局返回 429。过载时返回 503 和 `Retry-After: 1`。前端不会自动循环提交。

[数据库迁移](../Server/db/migrations/0006-challenge.sql) 建立挑战记录和最佳成绩两张表。榜单按快照走排序索引，榜外玩家按主键查个人最佳。读写并发预算、3 秒榜单缓存、过期记录分批清理和实测数据见 [P7 并发验收](High_Concurrency.md#p7-榜单读取和挑战结算)。

**成绩可信度取决于客户端。** 游戏客户端上报分数。平台能检查成绩范围和提交条件，无法证明每次操作。当前适用于休闲榜。涉及奖励或正式竞赛时，需要可信计分或可复验的输入记录，并补上异常成绩审核。

## 手机端验收

在 Windows 上使用 Chromium 和 Chrome 模拟触控。测试覆盖 320 × 568、390 × 844、568 × 320、844 × 390，设备像素比为 3。检查奖杯和状态区域、打开和关闭榜单、进入练习、放弃、登录入口及横竖屏长列表。横屏时左侧保留玩法信息，右侧排名单独滚动，底部操作区常驻。

| 入口 | 挑战中 | 结算 |
|---|---|---|
| ![手机挑战入口](assets/p7/phone-entry.png) | ![挑战计时](assets/p7/phone-play.png) | ![局末结算](assets/p7/phone-result.png) |

[手机个人排名](assets/p7/phone-board.png) · [窄屏榜单](assets/p7/compact-board.png) · [横屏榜单](assets/p7/landscape-board.png) · [桌面榜单](assets/p7/desktop-board.png)

上图取自隔离的本地测试库。结算时本局 6 分排名第一，其他测试账号提交后再次打开榜单时为第四。以下 20 行数据由界面测试模拟，用来单独检查横屏滚动。服务端另用 21 个账号验证排名上限。

| 横屏榜首 | 横屏榜尾 |
|---|---|
| ![榜首](assets/p7/landscape-top.png) | ![榜尾](assets/p7/landscape-tail.png) |

## 本机验证结果

2026-12-21 类型检查和构建通过。P7 集成套件 45 项、固定列表和协议回归 11 项全部通过。连续切换 100 次后只保留一个游戏实例。21 个账号的结算与个人排名、120 次读榜、读入口过载和 501 条过期记录的结果见 [并发实测](High_Concurrency.md#p7-榜单读取和挑战结算)。

Chrome 与 Edge 的渲染探测均通过 WebGPU、WebGL 2.0、WebGL 1.0、Canvas 2D 的连续降级。Playwright Chromium 未获得 WebGPU 适配器，从 WebGL 2.0 开始降级。三个浏览器各触发一次普通开局。手机真机、生产多实例和持续高负载仍需单独验收。

## 回归方法

```powershell
pnpm build:p7
pnpm test:p7
pnpm exec playwright test --output=test-results/p7-fixed
```

集成测试使用独立的临时数据目录，P1 至 P7 共用测试端口 5230–5232，需分开运行。固定列表回归使用 5210–5211。首次测试可运行 `.\Common\Tools\p0.ps1 browsers` 安装 Chromium。P7 服务启动后另开终端执行 `pnpm probe:p7`，可在本机已安装的浏览器中复测设备丢失。

- [玩家端集成测试](../Client/Player/tests/integration/p7-challenge.spec.ts) 验证已有 42 分的普通存档不带入挑战，暂停保留倒计时，服务器已收到成绩但响应丢失后能重试，返回普通游戏时仍能从 42 分继续。
- [服务端测试](../Server/tests/p7-challenge.spec.ts) 覆盖清单范围、重复结算、账号隔离、并发上榜、下架、回滚、重启、入口过载和过期清理。
- [运营后台测试](../Admin/tests/publishing.spec.ts) 检查审核、回滚和下架时展示对应版本规则。[协议测试](../Common/Contracts/src/bridge/v1/messages.test.ts) 检查跨会话消息、无效参数和读档限制。
