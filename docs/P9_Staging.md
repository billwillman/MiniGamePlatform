# P9 双实例预发布与恢复演练

[技术路线](README.md) · [目录规范](Directory_Convention.md) · [并发验收](High_Concurrency.md#p9-双实例与共享数据库) · [P8 战绩与成就](P8_Career.md) · [P10 设备与上线评审](P10_Release.md)

P9 是第 10 个阶段。本机已验证两个独立的 Node 进程、PostgreSQL 17、同一私有资源目录和三个独立的 HTTP 入口。云端配置与适配器已落盘。没有部署公网域名、连接云库、写入云桶或发送真实邮件。

## 本机运行

从工程根目录执行。Windows x64 可使用[便携工具脚本](../Common/Tools/p9-postgres.ps1)获取固定版本的 PostgreSQL 17.12，它会校验压缩包摘要，只解包到 `node_modules/p9-db/`。已有 PostgreSQL 17 工具时，可直接把 `P9_PG_BIN` 指向包含 `initdb`、`pg_ctl`、`pg_dump`、`createdb`、`pg_restore` 的 bin 目录，需同时有 pg_trgm 扩展。启动器独立建库，不连接系统服务。

```powershell
Set-Location -LiteralPath C:\MiniGamePlatform
.\Common\Tools\p0.ps1 install
.\Common\Tools\p9-postgres.ps1
.\Common\Tools\p0.ps1 p9
```

已安装依赖时，`pnpm build:p9` 执行类型检查和构建，`pnpm start:p9` 使用该构建。其他阶段共用构建目录，切回 P9 后先重新构建。默认监听地址均为 `127.0.0.1`。

| 入口 | 本机默认地址 | 用途 |
|---|---|---|
| [玩家端](http://127.0.0.1:5290/?game=webgl) | 5290 | 游客演示、账号、挑战与存档 |
| [运营后台](http://127.0.0.1:5291/) | 5291 | 解锁后进入“运营数据”，查看响应实例和最近告警 |
| 游戏分发 | 5292 | 仅提供有效预览与当前发布快照 |
| 进程 1 / 进程 2 | 5390–5392 / 5393–5395 | 本机轮询转发，保留公开 Host，不需要粘性会话 |
| PostgreSQL | 55590 | 单独的 P9 本地数据簇 |

`P9_PORT` 控制三个连续公开端口，服务端口从其加 100 开始。`P9_PG_PORT` 控制数据库端口。默认数据根目录为 `%LOCALAPPDATA%\MiniGamePlatform\P9`，可用 `P9_DATA` 覆盖。后台用该目录下的 `operator.key` 解锁，开发验证码在 `mail/`。若修改数据目录，以实际路径为准。密钥和邮件不进入网页静态目录。旧版 PGlite 数据不自动导入。首次运行只向本地库写入三个样例，重复迁移不重复发布。

用 Ctrl+C 有序停止入口、应用和本地数据库。意外退出后若旧数据库仍在运行，先用 `pg_ctl status -D` 核实 P9 的 postgres 目录与进程，再对该目录执行 `pg_ctl stop -m fast -w -D`，不要直接移除数据库锁文件。

## 数据与故障边界

- [服务入口](../Server/src/entries/staging.ts)装配 Drizzle 的 node-postgres 驱动。迁移进程独占数据库会话级迁移锁，记录各 SQL 的摘要，每个文件单独提交。服务进程只检查迁移版本。P1–P8 继续使用 PGlite。
- [本机网关](../Server/deploy/gateway.mjs)轮询连接中的进程。上游在返回响应头前断开时，仅无请求体的 GET 和 HEAD 可改投另一实例。写入失败后由业务核对修订号或局号。所有实例退出时返回 503。
- [新增表](../Server/db/migrations/0008-staging.sql)共享预览授权摘要与发信预算。预览有效 5 分钟，全局最多 256 个有效授权。每邮箱冷却 30 秒，所有实例共用数据库自然分钟预算。邮件投递失败时撤销对应验证码，已用预算保留。过期记录小批量清理。
- 发布事务切换数据库指针。每次访问先检查当前快照，再决定是否可用缓存或 304。榜单在 P9 只复用同时进行的查询，避免其他进程刷新成绩后继续展示旧榜。存档按账号、游戏、槽位、修订号写入，拒绝覆盖其他设备的新版本。
- `GET /healthz` 检查进程，`GET /readyz` 检查数据库和迁移。就绪探针不覆盖对象存储和邮件可用性。受管理授权保护的 `GET /api/v1/admin/status` 返回单进程计数，刷新可能看到另一实例。连接池、过载和慢请求等告警写入标准错误 JSON，同一连续告警 30 秒内去重。没有配置外部通知渠道。

## 手机端验收

断网时停止下一款游戏的预载，通知位于游戏工具栏下方。恢复网络后先检查就绪状态，失败可点“重新连接”。成功后保留当前游戏页面，不自动重发写请求。已登录的云端用户仍需确认游戏自身的保存结果。云邮件模式隐藏开发文件路径，验证码输入使用数字键盘和一次性验证码自动填充。

Chromium 模拟触控验证了玩家端 390 × 844、844 × 390 和后台 360 × 780、780 × 360。测试注入一次就绪检查 503，手动重连后同一 iframe 仍挂载。后台运营数据可触控刷新，未发现水平溢出。以下是本机截图，真机网络切换与软键盘行为留给 P10。

[竖屏断网](assets/p9/offline.png) · [横屏恢复](assets/p9/reconnected.png) · [后台监控](assets/p9/operations.png)

## 云端接入

P9 保留现有 Hono、ZIP 校验和数据库事务，用两个 Node 源站承载业务，Cloudflare Worker 负责受控边缘缓存。这样可以直接运行现有 Node 文件和压缩包代码。预发布容器将两端的静态产物一同打包，域名和接口权限仍隔离。

1. 使用[环境变量模板](../Server/deploy/.env.example)。构建时仅提供两个 `VITE_` 公开地址，不带路径和尾斜杠。运行时设置三个不同的 HTTPS Origin，玩家和游戏域须与构建记录一致。所有 `P9_` 密钥由部署环境注入，模板不自动加载。每个实例使用不同的 `P9_INSTANCE`，共享同一个随机生成的 64 位小写十六进制 `P9_OPERATOR_KEY`。后台域增加独立的访问控制，密钥轮换时同步更换所有实例。
2. 通过[容器模板](../Server/deploy/Dockerfile)在项目根目录构建，指定两个公开地址作为 build arg。也可直接用 `pnpm build:p9` 和 Node 启动。云端数据库连接串 `P9_DATABASE_URL` 使用 PostgreSQL 用户、密码、数据库名，可带 `sslmode=require`。代码强制校验证书，其他查询参数会被拒绝。迁移使用直连数据库，启用 pg_trgm 权限，执行一次 `node Server/dist/staging.mjs --migrate`。云环境不会自动填充样例。
3. 使用独立的私有 R2 桶。`P9_R2_ACCOUNT`、`P9_R2_BUCKET`、`P9_R2_ACCESS_KEY` 和 `P9_R2_SECRET_KEY` 仅授予目标桶所需读写权限。[R2 适配器](../Server/src/infrastructure/r2-store.ts)按 [R2 S3 接口](https://developers.cloudflare.com/r2/api/s3/api/)签名，原包存入 `uploads/`，待审和发布对象分别进入 `drafts/`、`released/`。分批并行度为 4，读取核对长度和内容摘要。禁止将桶直接公开。
4. 填写 `P9_RESEND_KEY`、`P9_MAIL_FROM`，使用已配置的发件域。邮件适配器通过 [Resend 发信接口](https://resend.com/docs/api-reference/emails/send-email)发送，超时 6 秒。需要用测试邮箱另验真实送达和失败配额。
5. 在两个私网副本运行 `node Server/dist/staging.mjs`，默认各开放 5390–5392。用[反向代理模板](../Server/deploy/Caddyfile)替换示例域名和副本名，保留 Host，按三个端口分别转发，按 [Caddy 健康检查](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)剔除未就绪副本。仅对外开放 HTTPS。P10 模板还包含按需启用的 origin-c，双实例使用时应保持 CANARY_PERCENT 为 0。
6. 配置 [Worker 路由](../Server/deploy/wrangler.toml)和[边缘逻辑](../Server/deploy/edge.mjs)。关闭其他绕过业务校验的缓存规则。带构建摘要的 JS/CSS 可以直接命中 [Cache API](https://developers.cloudflare.com/workers/examples/cache-api/)。游戏文件每次先回源验证 ETag，只有当前发布版本的 304 才能复用边缘字节。下架、源站不可用时不返回旧内容。API、目录和预览不写边缘缓存。云端需要核对域名、路由、缓存规则与实际回源流量。

构建时使用示例 HTTPS 域名在独立临时目录完成冻结依赖安装、前端与服务端编译、生产依赖打包。当前电脑没有 Docker，未运行容器和真实代理。云服务适配验证使用模拟响应。

## 回滚和备份恢复

- 游戏版本出错时，在运营后台按当前修订号回滚到已审核快照。下架后用旧 ETag 从另一实例复查 404。已下载到页面的游戏不会被远程强制关闭。
- 服务升级先保留上一镜像、公开地址和配置版本。先迁移兼容旧服务的表结构，再逐个替换实例并检查就绪状态。失败时摘除新实例，恢复旧镜像。禁止直接回退不兼容的数据库结构。
- 灾备演练先停止发布和写入，记录备份时间和快照清单。用受控的 PostgreSQL 工具执行 `pg_dump -Fc`，在私有位置保留对应的对象副本。将备份恢复到新空库，使用 `pg_restore --exit-on-error --no-owner --no-acl`，重新配置权限。检查版本指针、对象摘要、账号与存档后再切流。真实灾备需按事件时间清理可能复活的验证码、会话和预览授权，评估备份之后的写入差额。备份文件按敏感数据保管。
- [双实例测试](../Server/tests/p9-staging.mjs)在隔离环境中恢复到新库及另一份资源目录，停掉原进程后，用恢复出的数据启动并经 HTTP 对账。线上定时备份、异地存储和恢复时间目标尚待落实。

## 复测

```powershell
.\Common\Tools\p0.ps1 build:p9
.\Common\Tools\p0.ps1 test:p9
.\Common\Tools\p0.ps1 probe:p9
```

`test:p9` 使用临时目录、5310–5312、5410–5415 和 55591，先跑[云适配模拟](../Server/tests/p9-adapters.mjs)，再跑真实双进程、共享库、故障与手机模拟。默认截图在 `test-results/p9/`。需要更新文档截图时执行 `node Server/tests/p9-staging.mjs --screenshots`。`probe:p9` 要求独立的 P9 服务正在运行。

本机 P9 验收结果见[并发专项](High_Concurrency.md#p9-双实例与共享数据库)。另有 47 项 P8 回归和 11 项基础测试通过。Chrome、Edge 均走通 WebGPU → WebGL 2 → WebGL → Canvas 2D，Chromium 无 WebGPU 适配器，从 WebGL 2 开始降级，三个浏览器各只开局一次。
