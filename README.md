# MiniGamePlatform · FlipPlay

小游戏平台工作区，包含玩家端、创作者中心、运营后台、共享 SDK、服务端和数据库迁移。当前完整构建使用 `build:p50`，其中包含 [P51 创作者上传自动优化](docs/P51_Creator_Optimization.md)。

[三种运行模式](#三种运行模式) · [公网 IP 内测](#腾讯云公网-ip-内测) · [腾讯云中国内地部署准备](#腾讯云中国内地部署准备) · [Docker 部署](#docker-部署) · [文档索引](docs/README.md) · [目录规范](docs/Directory_Convention.md) · [本机验收](docs/P40_P50_Integration.md) · [并发与恢复](docs/High_Concurrency.md)

## 三种运行模式

| 模式 | 访问入口 | 数据与邮件 |
| --- | --- | --- |
| `development` 本地开发 | `http://127.0.0.1:6500` 至 `6503`，只监听回环 | 本机 PostgreSQL、开发数据目录、文件信箱 |
| `staging` 腾讯云 IP 内测 | `http://公网IPv4:6500` 至 `6503`，按来源 IPv4 放行 | 独立的容器 PostgreSQL、游戏数据卷、文件信箱，无需域名、R2 或 Resend |
| `production` 正式生产 | 四个不同的 HTTPS 域名 | 外部 TLS PostgreSQL、私有 R2、Resend，详见[正式部署](#docker-部署) |

在仓库根目录执行。Linux 可用 [platform.sh](Server/deploy/platform.sh) 按 `APP_ENV` 选择模式。开发模式也可直接使用下方 pnpm 命令。三个模式的构建产物绑定不同地址，切换模式或修改服务器 IP 后需重新构建。

### 腾讯云公网 IP 内测

在 Linux CVM 安装 Docker Engine、Compose v2、OpenSSL 和脚本所需的 awk。准备服务器公网 IPv4、测试手机或电脑的**出口 IPv4** 和管理员出口 IPv4。腾讯云安全组只向测试者开放 TCP 6500、6502、6503，向管理员开放这三个端口和 6501。来源按单 IP 设置为 `/32`。不要开放数据库、优化服务和内部试跑端口。

```sh
# 以下是文档示例地址。运行前依次替换为服务器、测试者、管理员的真实 IPv4。
export APP_ENV=staging
sh Server/deploy/platform.sh init 192.0.2.40 192.0.2.41 192.0.2.42
sh Server/deploy/platform.sh check
sh Server/deploy/platform.sh up
sh Server/deploy/platform.sh ps
```

`init` 只需执行一次，生成私有文件 `Server/deploy/.env.staging` 和独立随机测试密钥。`up` 会构建镜像、初始化数据库、放入基础样例并等待服务就绪。打开 `http://服务器公网IP:6500/` 试玩。6501 是运营，6502 是游戏资源，6503 是创作者中心。个人测试可以将测试者和管理员设为同一出口 IP。

**HTTP 内测只使用虚构账号、测试密钥和可公开的样例。** 来源限制不提供传输加密。请在受控网络中测试，勿输入真实账号密码或生产凭证。WebGPU、Service Worker 和离线缓存等能力请转到可信 HTTPS 环境验收。详见[测试验证码、切换 IP、停止服务和复测](docs/P53_Environments.md)。

## 运行本机演示

需要 Node.js 20.18 或更高版本、pnpm 10.32.1、Playwright Chromium 和支持 pg_trgm 的 PostgreSQL 17 工具。设置 `P9_PG_BIN` 指向 PostgreSQL 的 bin 目录。Windows x64 可用 [便携工具脚本](Common/Tools/p9-postgres.ps1) 准备到本地依赖目录。

在仓库根目录运行以下命令。`APP_ENV` 设为 `development` 或保持未设置。本地构建请留空 `VITE_PLAYER_ORIGIN` 和 `VITE_GAME_ORIGIN`。

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm run build:p50
pnpm run demo:p50
```

[玩家](http://127.0.0.1:6500/) · [运营](http://127.0.0.1:6501/) · [创作者](http://127.0.0.1:6503/)。作品资源使用端口 6502。`pnpm run start:p50` 使用独立开发库，与演示站共用端口，请分开运行。

[Godot 和 Cocos 演示包](Client/Samples/releases/) 随仓库提供。构建校验 SHA-256，包内各有 `licenses.json`。本地引擎复测可沿用已经生成的样例，干净检出会用仓库内的两份包。重新导出 Unity、Godot 的原始 Web 工程或运行 `test:optimizer` 需要另外准备[实包测试输入](docs/P51_Creator_Optimization.md#构建与复测)。依赖、编译目录、测试缓存、引擎编辑器、私有存储和本机数据库均留在仓库外。

## 腾讯云中国内地部署准备

首发面向中国内地用户。先确认备案主体、游戏类业务的前置审批要求和目标地域。小规模试运营建议从一台 **8 核 16 GB、100 GB SSD 的 x86_64 CVM** 和同地域的 **2 核 4 GB、50 GB 云 PostgreSQL 17** 起步。准备一个可管理 DNS 的域名，四站共用入口。公网带宽可先按 100 Mbps 峰值做预算，按实际回源量调整。以上是采购建议，尚未在腾讯云压测。

**当前版本仍使用 Cloudflare R2 和 Resend。** 下方命令适用于现有运行时。使用正式生产模式部署在腾讯云 CVM 上也需要这两项服务。无域名内测可先用上面的 `staging` 模式。若计划全栈使用腾讯云，请先完成 COS、邮件推送 SES 和境内 CDN 的适配与验收，勿将腾讯云密钥填入 R2 或 Resend 配置。详见[腾讯云采购和上线清单](docs/P52_Deployment.md#腾讯云中国内地部署准备)。

## Docker 部署

本节用于 `production`。无域名测试请使用[公网 IP 内测](#腾讯云公网-ip-内测)。从仓库根目录执行。使用 Linux Docker Engine 和 Compose v2，部署文件位于 [Server/deploy](Server/deploy/)。[完整部署与故障处理](docs/P52_Deployment.md) 包含私有 CA、独立优化服务、联机分片、回滚和隔离测试。

| 入口 | 示例域名 | Compose 变量 | 内部端口 |
| --- | --- | --- | ---: |
| 玩家端 | play.example.com | `PLAYER_HOST` | 5390 |
| 运营后台 | admin.example.com | `ADMIN_HOST` | 5391 |
| 作品资源 | games.example.com | `GAME_HOST` | 5392 |
| 创作者中心 | creator.example.com | `CREATOR_HOST` | 5393 |

### 1. 准备域名和配置

将四个域名解析到入口机器，开放 TCP 80、443 和可选的 UDP 443。只有 [Caddy](Server/deploy/Caddyfile) 发布宿主机端口。准备可信 TLS 的 PostgreSQL 17 直连库、私有 R2 桶和 Resend 已验证发件地址。迁移账号需能启用 `pg_trgm`。上线前备份数据库和对象存储，并给运营域设置独立访问控制。

```sh
# 首次部署时创建。已有 .env 会保留。
test -f Server/deploy/.env || cp Server/deploy/compose.env.example Server/deploy/.env
chmod 600 Server/deploy/.env
```

编辑 `Server/deploy/.env`，按[模板](Server/deploy/compose.env.example)填写四个不同的小写域名，省略协议、端口和路径。设置 `P9_DATABASE_URL`、`P9_R2_*`、`P9_RESEND_KEY`、`P9_MAIL_FROM` 和 `P9_OPERATOR_KEY`。运营密钥可用 `openssl rand -hex 32` 生成，妥善保存。每个版本指定唯一的 `IMAGE_TAG`，例如 Git 短提交号。勿将真实配置提交到仓库。

### 2. 构建、迁移与启动

```sh
compose() {
  docker compose --env-file Server/deploy/.env -f Server/deploy/compose.yaml "$@"
}
compose config --quiet &&
compose build origin-a &&
compose build realtime optimizer &&
compose up -d --no-build --wait --wait-timeout 240
compose ps -a
compose logs --tail=30 migrate origin-a origin-b realtime optimizer
```

[Compose](Server/deploy/compose.yaml) 从域名生成构建和运行地址。修改玩家或作品域名后重新构建。一次性 `migrate` 返回 0 后两个 HTTP 副本和联机服务才启动。迁移不预置本地演示账号或作品。独立 `optimizer` 负责普通试跑和 Unity、Godot 上传优化，使用带沙箱的 Chromium。`realtime` 统一处理两个 WebSocket 分片。两者均无公网监听端口。

### 3. 验收与回滚

```sh
check_sites() {
  for key in PLAYER_HOST ADMIN_HOST GAME_HOST CREATOR_HOST
  do
    site=$(compose exec -T caddy printenv "$key") || return 1
    printf '%s ' "$site"
    curl -fsS --max-time 10 "https://$site/readyz" || return 1
    printf '\n'
  done
}
check_sites
```

上面的命令从 Caddy 容器读取四个域名。检查四站均返回 `{"ready":true}`，`migrate` 显示 `Exited (0)`，两个副本、联机和优化容器均为 `healthy`。再用正式绑定验证邮件、上传试跑、发布、联机和手机端。回滚前核实当前数据库兼容性，恢复上一版配置和 `IMAGE_TAG`，在旧镜像仍保留的情况下执行 `compose up -d --no-build --wait --wait-timeout 240`。保留 Caddy 数据卷。详细操作与非容器入口见[部署手册](docs/P52_Deployment.md)。
