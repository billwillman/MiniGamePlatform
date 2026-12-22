# MiniGamePlatform · FlipPlay

小游戏平台工作区，包含玩家端、创作者中心、运营后台、共享 SDK、服务端和数据库迁移。当前完整构建使用 `build:p50`，其中包含 [P51 创作者上传自动优化](docs/P51_Creator_Optimization.md)。

[文档索引](docs/README.md) · [目录规范](docs/Directory_Convention.md) · [本机验收](docs/P40_P50_Integration.md) · [并发与恢复](docs/High_Concurrency.md)

## 运行本机演示

需要 Node.js 20.18 或更高版本、pnpm 10.32.1、Playwright Chromium 和支持 pg_trgm 的 PostgreSQL 17 工具。设置 `P9_PG_BIN` 指向 PostgreSQL 的 bin 目录。Windows x64 可用 [便携工具脚本](Common/Tools/p9-postgres.ps1) 准备到本地依赖目录。

在仓库根目录运行以下命令。本地构建请留空 `VITE_PLAYER_ORIGIN` 和 `VITE_GAME_ORIGIN`。

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm run build:p50
pnpm run demo:p50
```

[玩家](http://127.0.0.1:6500/) · [运营](http://127.0.0.1:6501/) · [创作者](http://127.0.0.1:6503/)。作品资源使用端口 6502。`pnpm run start:p50` 使用独立开发库，与演示站共用端口，请分开运行。

[Godot 和 Cocos 演示包](Client/Samples/releases/) 随仓库提供。构建校验 SHA-256，包内各有 `licenses.json`。本地引擎复测可沿用已经生成的样例，干净检出会用仓库内的两份包。重新导出 Unity、Godot 的原始 Web 工程或运行 `test:optimizer` 需要另外准备[实包测试输入](docs/P51_Creator_Optimization.md#构建与复测)。依赖、编译目录、测试缓存、引擎编辑器、私有存储和本机数据库均留在仓库外。

## 部署准备

1. 参考 [环境变量模板](Server/deploy/.env.example)，为四个入口设置不同的 HTTPS 域名。构建时传入 `VITE_PLAYER_ORIGIN` 和 `VITE_GAME_ORIGIN`，分别与运行时玩家端和作品资源站地址完全一致，末尾不带斜杠。执行冻结安装与 `pnpm run build:p50`。
2. 保持工作区相对路径，保留 `Client/Player/dist-p50`、`Client/Creator/dist-p50`、`Admin/dist-p50`、`Server/dist-p50`。优化工作进程还会读取 `Server/deploy`、`Server/src/modules/publishing/trial-quality.mjs` 和 `Common/Tools/engine-parts.mjs`，需要工作区依赖和 Chromium。
3. 在部署环境注入 PostgreSQL 连接、私有 R2、邮件服务和运营密钥。`P9_OPERATOR_KEY` 需要 64 个小写十六进制字符。迁移前备份目标库，使用直连地址运行一次 `node Server/dist-p50/staging.mjs --migrate`。远端迁移只建表和升级结构，演示站的账号和游戏不会自动发布到线上。
4. 每个 HTTP 实例使用不同的 `P9_INSTANCE`，运行 `node Server/dist-p50/staging.mjs`。独立运行 `pnpm run worker:optimizer` 消费试跑及优化任务。反向代理保留请求 Host，逐个检查 `/readyz`，作品资源需保留 Brotli 响应头。

| 入口 | 默认内部端口 | 域名变量 |
| --- | ---: | --- |
| 玩家端 | 5390 | `P9_PLAYER_ORIGIN` |
| 运营后台 | 5391 | `P9_ADMIN_ORIGIN` |
| 作品资源 | 5392 | `P9_GAME_ORIGIN` |
| 创作者中心 | 5393 | `P9_CREATOR_ORIGIN` |

`Server/deploy/Dockerfile` 和 `Caddyfile` 保留原 P9 三站示例。使用容器部署当前版本时还需适配四站构建、创作者路由和独立试跑环境。公网域名、真实邮件、云存储、联机服务及真机容量需要在目标环境单独验收。
