# P6 最近玩过与快速续玩

[技术路线](README.md) · [目录规范](Directory_Convention.md) · [P5 渲染兼容性](P5_Graphics.md) · [高并发设计与容量验收](High_Concurrency.md) · [P7 限时挑战榜](P7_Leaderboard.md)

从玩家端顶部的“最近玩过”返回上次打开的游戏。手机上使用时钟图标。登录用户可以在另一台设备查看进度，从列表直接接着玩。演示、待机预载、运营预览和浏览列表都不会增加游玩记录。

## 本机启动

```powershell
Set-Location -LiteralPath C:\MiniGamePlatform
.\Common\Tools\p0.ps1 install
.\Common\Tools\p0.ps1 p6
```

已有当前依赖时可跳过安装。`pnpm p6` 会构建并启动，`pnpm build:p6` 执行类型检查及构建，`pnpm start:p6` 使用现有产物。只监听本机，停止前台进程按 Ctrl+C。

| 入口 | 用途 |
|---|---|
| [玩家端](http://127.0.0.1:5260/) | 首次打开没有记录。可以先[玩一局落日飞行](http://127.0.0.1:5260/?game=canvas-2d)，退出游玩后再打开历史 |
| [运营后台](http://127.0.0.1:5261/) | 使用 `%LOCALAPPDATA%\MiniGamePlatform\P6\operator.key` 解锁 |
| `127.0.0.1:5262` | 游戏分发与隔离预览 |

P6 沿用独立的开发数据目录。默认位置为 `%LOCALAPPDATA%\MiniGamePlatform\P6`。`P6_DATA` 指定私有数据路径，`P6_PORT` 指定连续三个端口的起点。登录验证码写入该目录的 `mail`，不会发送真实邮件。首次启动初始化三个样例，P5 账号和存档未自动迁移。不要让两个本地服务同时打开同一个数据库目录。

## 使用与恢复

1. 选择一款游戏，点“开始游戏”或直接操作演示画面。接管后记录游戏，退出游玩后可以从顶部打开面板。打开面板会暂停演示，关闭后恢复。游玩期间隐藏入口。
2. 游客只在浏览器记录最近 24 款游戏的 ID 和开局时间，使用“去玩”重新进入。浏览器禁用存储时，本页仍可查看。登录后单独读取账号列表，游客记录不会自动并入账号。退出账号后回到该浏览器的游客列表。
3. 登录玩家看到最近 24 款在架游戏，每款只出现一次。存在自动存档时显示“继续”和存档分数，0 分的有效存档也能继续。完成游戏后由原有存档协议决定是否保留进度。点击时重新检查游戏版本，读取最新进度，交给支持存档的游戏。游戏作者仍须处理跨版本存档格式兼容。
4. 点击“管理”可以将一款游戏移出列表，保留云存档、收藏、原始局记录及统计。再次正式游玩会重新显示。另一台设备刚开过新局时，旧页面的移除请求会被拒绝，刷新后再操作。
5. 下架或版本变化、读档失败时保留原游戏，允许刷新。准备期间重复点击只会发起一次操作。关闭面板或切入后台后，迟到的读取结果不会自动启动游戏。若校验完成后游戏脚本加载失败，沿用舞台重试入口。

![桌面端游玩记录](assets/p6/desktop.png)

## 手机端验收

手机采用底部面板，竖屏单列，短横屏按可用宽度排列，列表内部滚动。标题、管理与关闭控件保留在顶部。入口和列表操作按钮按至少 44 像素高度布局。

| 顶部时钟入口 | 竖屏续玩 | 小屏移除 |
|---|---|---|
| ![320 宽入口](assets/p6/entry.png) | ![390 宽续玩](assets/p6/recent-390.png) | ![管理最近列表](assets/p6/recent-320.png) |

![横屏游戏列表](assets/p6/recent-568.png)
![从列表进入游戏](assets/p6/playing.png)

本机浏览器模拟 320×568、375×812、390×844、430×932、568×320、667×375、844×390 和 932×430，检查 3 倍像素密度、触控、旋转、不对称安全区、顶部控件和存储受限。截图来自隔离测试账号。手机真机、内嵌 WebView 和多地域网络仍需单独验证。

## 接口和代码位置

P6 的公开目录通过 `recent: 1` 启用功能。旧阶段没有此标识，玩家页不显示新入口。个人记录与存档不进入公共目录。身份从现有登录会话获得，`X-Player` 用于检测账号变化。

| 请求 | 行为 |
|---|---|
| `GET /api/v1/player/recent` | 登录后返回 `version: 1` 与 `games`。每项含当前发布信息、毫秒时间 `playedAt`、列表修订号字符串 `revision` 和自动存档分数 `score`。无可用存档时为 `null`。响应禁用缓存，不传存档正文 |
| `POST /api/v1/player/recent/hide` | 提交 `game` 与 `revision`。同一修订可重复移除。参数无效返回 400，登录状态无效返回 401，新局覆盖旧修订返回 409 |
| `GET /catalog.json?ids=...` | 游客批量解析在架版本。点击记录后按 ID 复核快照，避免启动已撤回的旧版本 |
| `GET /api/v1/player/games/:game/saves/auto` | 登录后只在选中具体游戏时读取存档正文。写入继续使用原有存档修订号与局号校验 |

- [最近面板](../Client/Player/src/features/recent.ts) 和 [响应式布局](../Client/Player/src/features/recent.css) 处理展示、游客记录、取消与重试。[玩家入口](../Client/Player/src/main.ts) 复用 [进度管理](../Client/Player/src/bridge/progress.ts) 和游戏会话。无需修改游戏包。
- [跨端契约](../Common/Contracts/src/api/v1/recent.ts) 约束返回数量和记录格式。[玩家路由](../Server/src/entries/player.ts) 独立控制历史请求预算，[查询模块](../Server/src/modules/feed/recent.ts) 联查在架快照和存档摘要。
- [数据库迁移](../Server/db/migrations/0005-recent.sql) 首次创建索引与触发器，并从已有登录用户的开局记录回填。每次登录用户开局在原事务内更新一行，按账号与游戏去重，心跳、暂停和存档不改变排序。历史记录修订号和存档修订号相互独立。

## 复测

2026-12-21 在本机通过类型检查和构建。P6 集成套件 39 项、固定目录与协议回归 10 项全部通过。后者包括连续换游 100 次后仅保留一个实例。长列表触控用例模拟 24 项目录，另用 25 款实际发布的测试包验证服务端上限。Chrome 和 Edge 的游戏设备丢失测试从 WebGPU 逐级切换至 Canvas 2D，Playwright Chromium 从 WebGL 2.0 开始，每个浏览器各开局一次。

首次测试可执行 `.\Common\Tools\p0.ps1 browsers` 安装 Chromium。使用 `pnpm build:p6` 后执行 `pnpm test:p6`。P1 至 P6 共用 5230–5232 测试端口，请分开运行。用 `pnpm exec playwright test --output=test-results/p6-fixed` 运行固定目录及协议测试。启动 P6 后可用 `pnpm probe:p6` 回归 WebGPU 与 WebGL 的设备丢失降级。

[玩家端用例](../Client/Player/tests/integration/p6-recent.spec.ts) 包含游客去重、跨设备进度、弱网、下架、取消及手机布局。[服务端用例](../Server/tests/p6-recent.spec.ts) 覆盖并发读写、修订冲突、重启恢复、列表上限、发布与回滚。测量范围和并发数据见 [高并发设计与容量验收](High_Concurrency.md)。
