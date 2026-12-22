# P20 许愿广场、多语言与发布验收

[技术路线](README.md) · [开发计划](P11_P20_Roadmap.md) · [目录规范](Directory_Convention.md) · [高并发设计](High_Concurrency.md) · [本次评审报告](assets/p20/report.html)

2026-12-22，**本机通过，线上暂缓**。本轮基于 P11–P18 增加许愿、投票、运营反馈、投诉处理和中英文界面。本页记录的 P20 评审仅覆盖平台功能和单机游戏。后续含双人联机的集成版本见 [P19 联机验收](P19_Multiplayer.md)。

## 体验流程

1. 打开[玩家端](http://127.0.0.1:5500/)，进入「发现 → 许愿广场」。游客可浏览公开愿望。首次启动没有公开愿望，测试用数据保留在独立测试环境。
2. 点「写愿望」登录，使用本机开发信箱中的验证码。填写标题和玩法描述，提交后在「我的」查看审核状态和反馈。
3. 在[运营站](http://127.0.0.1:5501/)解锁，进入「许愿审核 → 待审核」。公开后会出现在广场。进入「已公开」可以采纳、标记已实现或隐藏。拒绝、采纳、标记已实现或隐藏时需填写反馈。
4. 用另一浏览器会话登录第二个账号，投票后到「已支持」核对。再次点击可撤票。举报后由运营在「举报」队列决定忽略单条举报或隐藏对应愿望。隐藏后作者可以在「我的」看到原因，其他玩家无法再投票。
5. [创作者中心](http://127.0.0.1:5503/)沿用[网页版上传与推荐审核流程](P11_P18_Integration.md)。在 P20 使用 `Server/dist-p20/samples/` 下的样例包。独立游戏文件站使用 5502 端口。

本机数据目录为 `%LOCALAPPDATA%\MiniGamePlatform\P20\`，开发信箱为 `mail\`，运营解锁文件为 `operator.key`。请保持这些文件私有。P20 默认独立存储，不自动迁移 P18 测试账号、游戏和存档。

## 中英文与移动端

玩家端在「发现」顶部使用 EN 或中文按钮。创作者中心、运营站和离线页各有语言入口。手动切换会重新加载页面，未提交的表单应先保存。各站按自身来源保存 `flipplay.language`。可用[英文玩家端](http://127.0.0.1:5500/?lang=en)和[简体中文玩家端](http://127.0.0.1:5500/?lang=zh-CN)临时覆盖。首次访问、未知语言及缺少翻译的界面文本回退到简体中文。

翻译范围是平台界面。游戏内部文字、作品资料、昵称、愿望、审核反馈等原文保留。部分运行诊断和服务端错误仍显示中文。测试特意提交了标题为「登录」的愿望，确认切换英文后该标题保留原文。

| 环境 | 截图与核对项 |
|---|---|
| 桌面 1366 × 768 | [游客空列表](assets/p20/desktop.png)与未登录提交引导 |
| 模拟触屏 390 × 844 | [写愿望](assets/p20/compose.png)、[运营审核](assets/p20/review.png)、[投票与反馈](assets/p20/board.png) |
| 模拟触屏 320 × 568 | [英文首页](assets/p20/home-en.png)、[发现页](assets/p20/discover-en.png)、[许愿广场](assets/p20/board-en.png) |
| 模拟触屏 320 × 640 | [运营标签换行](assets/p20/admin-en.png)、[创作者登录](assets/p20/creator-en.png) |
| 模拟触屏 844 × 390 | [横屏许愿广场](assets/p20/landscape.png) |

## 启动与复测

在工程根目录执行。初次安装按 [P10 环境说明](P10_Release.md)准备 PostgreSQL 17、Chromium 与 WebKit。Windows 长 PATH 环境可使用项目脚本。

```powershell
.\Common\Tools\p0.ps1 build:p20
.\Common\Tools\p0.ps1 test:p20
.\Common\Tools\p0.ps1 review:p20
.\Common\Tools\p0.ps1 start:p20
```

日常开发可直接执行 `pnpm run p20` 构建并启动。复查已验收的版本用 `pnpm run start:p20` 启动现有产物。`review:p20` 只评估已有结果。构建变化、验收证据缺失或超过 24 小时时应重新执行 `test:p20`。本次另用不匹配的构建标识验证了评审拒绝复用其他版本的结果。

| 用途 | 网关 | 内部服务 | PostgreSQL |
|---|---|---|---|
| 本机日常双进程 | 5500–5503 | 5600–5607 | 15520 |
| 平台集成测试 | 5510–5513 | 5610–5617 | 15521 |
| 容量和设备评审 | 5520–5523 | 5620–5631 | 15522 |

开发启动可用 `P20_DATA`、`P20_PORT` 和 `P20_PG_PORT` 修改数据目录、首个网关端口与数据库端口。验收运行在临时数据目录。不要并行运行两套 P20 测试。

## 接口与数据一致性

[接口契约](../Common/Contracts/src/api/v1/wishes.ts) · [路由](../Server/src/entries/wishes.ts) · [业务模块](../Server/src/modules/wishes/board.ts) · [迁移](../Server/db/migrations/0014-wishes.sql) · [自动化用例](../Server/tests/p20-wishes.mjs)

| 接口 | 行为 |
|---|---|
| `GET /api/v1/player/wishes` | `view=latest/planned/voted/mine`，按 ID 倒序，每页 12 条，用返回的 `cursor` 取下一页。已支持和我的需要登录 |
| `POST /api/v1/player/wishes` | `nonce` 为 UUID v4，标题 2–60 字，描述 2–600 字。每人最多 5 条待审，同一账号重试相同提交返回原编号，改内容复用编号返回 409 |
| `POST /api/v1/player/wishes/:id/vote` | `on` 指定期望支持状态。返回当前票数和本人投票状态 |
| `POST /api/v1/player/wishes/:id/report` | `reason` 为 2–240 字，同一玩家对同一愿望只保留一条举报。禁止自我举报 |
| `GET /api/v1/admin/operations/wishes` | 运营鉴权后可用 `view=review/public/reports/archive`，举报原因只在运营队列提供 |
| `POST /api/v1/admin/operations/wishes/:id` | 提交 `revision`、`action` 和 `feedback`。忽略举报还需 `complaint` 编号。公开时反馈可留空，其余操作需要 2–240 字 |

公开列表只展示征集中、已采纳、已实现三种状态，并应用社交屏蔽和账号限制。采纳后可退回征集，隐藏后可重新公开，拒绝为终态。运营处理使用事务和版本号，旧请求返回 409。忽略举报的备注只写内部记录，保留之前的公开反馈。隐藏愿望时一起结清未处理的举报。审核动作按版本写入 `wish_decisions`。

## 验收结果与发布条件

- [平台集成](assets/p20/platform.json)覆盖 P11–P18。许愿用例在两个应用进程间验证了 8 次重复提交只生成一条、8 次相同版本审批只有一次成功、16 次并发支持只记一票、16 次撤票后归零。两个不同账号支持后为两票，数据库明细与分片汇总一致。另测了屏蔽、举报去重、内部备注、隐藏、作者反馈、审计记录和 14 条内容翻页。
- [本机混合负载](assets/p20/capacity.json)共 50,248 次请求，错误为零，完成 10,777 次存档写入核对。候选流量按 0%、1%、5%、10%、0% 切换，并测试实例退出、冷启动与回退。分阶段延迟及适用范围见[高并发设计](High_Concurrency.md)。
- [设备模拟](assets/p20/mobile.json)覆盖 Chromium 和 WebKit 触控、首帧、横竖屏和断网恢复。真实设备帧率、功耗、内存与外网容量仍须实测。
- [评审结论](assets/p20/review.json)为 `local=PASS`、`release=HOLD`。Android、iOS 真机，云端资源、邮件和监控，目标地区容量，备份恢复与告警，真实灰度及回退仍缺证据。

按 [P10 现场证据格式](P10_Release.md)准备本构建的 `android.json`、`ios.json` 和 `field.json`，将 `P20_FIELD_DIR` 指向私有证据目录，再执行 `review:p20`。证据齐全后进入人工评审。脚本不会自动上线。含联机的版本另用 `test:p19` 和 `review:p19`，与本页验收结果分开。
