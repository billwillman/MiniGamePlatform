# P8 个人战绩与成就

[首版阶段与后续建议](README.md#首版还有几个阶段) · [目录规范](Directory_Convention.md) · [P7 限时挑战榜](P7_Leaderboard.md) · [P9 预发布与恢复](P9_Staging.md) · [并发预算](High_Concurrency.md#p8-个人战绩预算)

P8 是从 P0 开始的第 9 个阶段。登录[玩家端](http://127.0.0.1:5280/?game=webgl)，点击右上角“我的”或手机头像，打开“战绩与成就”。在限时挑战榜也可直接点击“我的战绩”。关闭后回到原来的面板。

## 本机运行

```powershell
Set-Location -LiteralPath C:\MiniGamePlatform
.\Common\Tools\p0.ps1 p8
```

已有依赖时也可以运行 `pnpm p8`。首次安装使用 `.\Common\Tools\p0.ps1 install`。`pnpm build:p8` 执行类型检查和构建，`pnpm start:p8` 使用已构建的文件。

| 服务 | 地址或位置 |
|---|---|
| 玩家端 | [落日飞行](http://127.0.0.1:5280/?game=canvas-2d)、[霓虹疾驰](http://127.0.0.1:5280/?game=webgl)、[节拍脉冲](http://127.0.0.1:5280/?game=rhythm) |
| 运营后台 | [版本管理](http://127.0.0.1:5281/)，使用 P8 数据目录下的 `operator.key` 解锁 |
| 游戏域 | `127.0.0.1:5282` |
| 私有数据 | 默认在 `%LOCALAPPDATA%\MiniGamePlatform\P8`，登录验证码写入 `mail` 子目录，登录框提示具体文件 |

使用 `P8_PORT` 设置连续三个端口的起点，使用 `P8_DATA` 指定独立数据位置。只监听本机。P7 和 P8 的账号、数据库及资源各自独立。P8 从新结算的挑战开始统计。旧版只保留最佳成绩和短期局记录，无法准确回填全部历史场次。

## 计数与解锁

登录并完成限时挑战后，结算页提示本局新解锁的成就。游客练习、普通游玩、演示、预览、放弃和未完成的挑战均不累计。完成一局即使是 0 分也计入场次。成就为个人展示用途，没有奖励发放。

| 成就 | 获得条件 |
|---|---|
| 初登赛场 | 完成第一局 |
| 渐入佳境 | 任一局达到该版本分数上限的 50%，奇数上限向上取整 |
| 多面手 | 完成 3 款不同游戏的挑战 |
| 十战磨砺 | 完成 10 局 |
| 完美一局 | 任一局取得满分 |
| 百战老将 | 完成 100 局 |

汇总展示解锁进度、完成局数、不同游戏数和满分次数。“游戏战绩”展示最近挑战的最多 12 款游戏。同一游戏发布多个版本仍只算一款。游戏内累计局数跨版本，最佳分和上局分只对应上一次挑战的版本。版本更新后保留历史标记，下架后隐藏标题，原版本回滚后可以重新对应。

## 接口与数据一致性

- 公开目录用 `career: 1` 表示支持此功能。玩家页只在登录后开放入口。`GET /api/v1/player/career` 根据当前会话读取个人战绩，返回 `version`、`totals` 与 `records`。账号不匹配返回 401。响应带 `private, no-store`，不返回账号 ID、邮箱、局号或存档数据。
- `POST /api/v1/player/leaderboards/{game}/finish` 沿用 P7 请求字段。成功响应增加 `unlocked` 数组。同一局号与相同成绩重试返回原有解锁列表。更改已结算成绩返回 409。超出 30 分钟凭证有效期后不能重提。
- [挑战结算](../Server/src/modules/leaderboard/challenge.ts) 在同一事务中更新个人最佳、局记录、每款游戏和账号汇总。积分与满分条件取自已发布快照。客户端分数的可信度限制沿用 [P7](P7_Leaderboard.md#接口与并发)。
- [汇总服务](../Server/src/modules/leaderboard/career.ts) 按账号合并重叠的读请求。每次只取汇总和有限的游戏记录，单次查询保证两部分视图一致。[迁移脚本](../Server/db/migrations/0007-career.sql) 保存累计数据和按时间读取的索引。挑战凭证过期清理不影响战绩。
- [共享契约](../Common/Contracts/src/api/v1/career.ts) 统一成就条件和返回值校验。[玩家面板](../Client/Player/src/features/career.ts) 请求超时可重试，关闭面板会取消读取并忽略迟到结果。切换页签和横竖屏不会重新请求。

## 手机端验收

在 Windows 上用 Chrome 和 Playwright Chromium 模拟触控，设备像素比为 3。截图来自独立测试库，包含三款游戏的测试分数。手机真机和生产多实例压测仍待验收。

| 账号入口 | 已解锁与进度 | 分游戏成绩 |
|---|---|---|
| ![账号入口](assets/p8/phone-entry.png) | ![成就徽章](assets/p8/medals-390.png) | ![游戏战绩](assets/p8/games-390.png) |

| 窄横屏 | 宽横屏 |
|---|---|
| ![568 横屏](assets/p8/games-568.png) | ![844 横屏](assets/p8/medals-844.png) |

[首次使用](assets/p8/phone-empty.png) · [320 竖屏徽章](assets/p8/medals-320.png) · [320 竖屏战绩](assets/p8/games-320.png) · [568 横屏徽章](assets/p8/medals-568.png) · [844 横屏战绩](assets/p8/games-844.png) · [桌面截图](assets/p8/desktop.png)

[手机回归](../Client/Player/tests/integration/p8-career.spec.ts) 通过模拟 12 条记录和 80 字标题，检查 320 × 568、390 × 844、568 × 320、844 × 390 下列表末项、汇总区、关闭按钮和返回路径。另用[完整挑战](../Client/Player/tests/integration/p7-challenge.spec.ts) 验证服务器已接收成绩后丢失响应，同局重提仍只累计一次。

## 验证结果

2026-12-21 类型检查、构建、47 项集成测试和 11 项固定列表与协议测试通过。Chrome 与 Edge 在 WebGPU、WebGL 2.0、WebGL 1.0、Canvas 2D 之间逐级降级。Playwright Chromium 未获得 WebGPU 适配器，从 WebGL 2.0 开始降级，三个浏览器各开局一次。多账号读取、成就阈值和 110 局对账见 [P8 并发实测](High_Concurrency.md#p8-个人战绩与成就实测)。

## 验证方法

```powershell
pnpm build:p8
pnpm test:p8
pnpm exec playwright test --output=test-results/p8-fixed
```

P1 至 P8 集成测试共用 5230–5232 端口，需分开运行。固定列表与协议测试使用 5210–5211。P8 正常启动后另开终端执行 `pnpm probe:p8`，检查渲染后端与设备丢失恢复。测试使用本地临时数据，不需要把测试账号导入常用数据库。
