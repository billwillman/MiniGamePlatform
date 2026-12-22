# MiniGamePlatform · FlipPlay

小游戏平台工作区，包含玩家端、创作者中心、运营后台、共享 SDK、服务端和数据库迁移。当前完整构建使用 `build:p50`，其中包含 [P51 创作者上传自动优化](docs/P51_Creator_Optimization.md)。

[内测端口与登录](#内测端口与登录) · [后台访问与审批](#后台访问与审批) · [Linux 服务器检查](#linux-服务器检查) · [旧服升级](#从验证码版本升级) · [镜像发布与离线部署](#镜像发布与离线部署) · [三种运行模式](#三种运行模式) · [公网 IP 内测](#腾讯云公网-ip-内测) · [腾讯云中国内地部署准备](#腾讯云中国内地部署准备) · [Docker 部署](#docker-部署) · [文档索引](docs/README.md) · [目录规范](docs/Directory_Convention.md) · [本机验收](docs/P40_P50_Integration.md) · [并发与恢复](docs/High_Concurrency.md)

## 内测端口与登录

腾讯云公网 IP 内测使用 `APP_ENV=staging`。即使服务器只有 SSH 终端，也可以直接用电脑或手机浏览器访问。将下表中的 `服务器公网IP` 换成 `Server/deploy/.env.staging` 里的 `STAGING_IP`。正式生产使用[四个 HTTPS 域名](#docker-部署)。

| 站点 | 浏览器地址 | 登录方式 |
| --- | --- | --- |
| 玩家站 | `http://服务器公网IP:6500/` | 游客可浏览和游玩。注册、登录和创作者申请在这里办理 |
| **运营管理后台** | **`http://服务器公网IP:6501/`** | 网关不限来源 IP。账号固定为 `admin`，输入内测管理员密码登录 |
| 作品资源 | `http://服务器公网IP:6502/readyz` | 已发布资源公开，预览需要授权。根路径没有独立首页 |
| 创作者中心 | `http://服务器公网IP:6503/` | 仅审核通过的创作者可用原邮箱和密码登录工作台 |

**玩家和创作者可以在电脑和手机上共用账号**。用虚构邮箱和 12 至 128 个字符的专用测试密码注册一次，其他设备直接登录，无需配对或查看服务器文件。内测网关对四站均不限制来源 IP，换网络无需改配置。腾讯云安全组和主机防火墙规则仍然有效。详见[内测访问范围](docs/P53_Environments.md#腾讯云-cvm-无域名内测)。

### 创作者申请与登录

1. 在 6500 注册或登录，点「我的 → 申请成为创作者」，填写 2 至 240 个字符的申请理由。
2. 管理员在 6501 点「审核创作者申请」，核对后批准或拒绝。拒绝后可在玩家站补充说明并重新申请。
3. 审核通过后，在 6503 用原玩家账号独立登录。只有创作者可以上传游戏包和管理自己的作品。暂停创作权限后，玩家站仍能使用，恢复权限后需要重新登录工作台。

管理权限和创作者权限分别授予。好友试玩邀请由 6500 打开，无需创作者身份。管理员可以审批和下架作品，不能通过管理后台代替作者上传游戏包。

升级此版本需要同时更新应用镜像和前端。只重启网关不会更新权限逻辑。旧版创作者会话首次访问需重新登录，保留玩家账号、原有审批和作品。

### 后台访问与审批

管理员在自己的浏览器打开 `http://服务器公网IP:6501/`，点击「管理登录」。内测账号已填好 `admin`，无需注册。此账号与玩家、创作者账号分开。正式环境仍使用管理密钥。

1. 也可直接点「审核创作者申请」，输入管理员密码进入待审列表，核对申请后点「批准」。HTTP 内测仅限可信网络，不要复用正式密码。
2. 换网络后可直接登录，6501 无需绑定管理员 IP。连接超时时检查腾讯云安全组和主机防火墙的 TCP 6501 入站规则。
3. 旧版网关返回 403 时，在腾讯云终端执行下方更新命令。适用于已初始化、在 CVM 上从源码构建的内测站。

```sh
cd ~/MiniGamePlatform && git -c http.version=HTTP/1.1 pull --ff-only origin main && sudo env APP_ENV=staging sh Server/deploy/platform.sh up
```

更新会保留配置和数据卷，按需重建 Caddy。TCR 和离线镜像按[镜像交付说明](docs/P54_Image_Delivery.md)更新。

### 在 OrcaTerm 中预览管理后台

在腾讯云 OrcaTerm 的 **Shell** 标签页中，可用 [Carbonyl](https://github.com/fathyb/carbonyl) 直接在终端里渲染网页。服务器需要有 Docker，无需安装图形桌面或 Firefox。以下命令使用当前内测地址，其他服务器请将 IP 换成对应的 `STAGING_IP`。

```bash
sudo docker run --rm -it fathyb/carbonyl http://150.158.36.151:6501
```

首次运行需要下载第三方镜像。按 `Ctrl+C` 退出，容器停止后会自动删除。画面清晰度和鼠标操作取决于终端支持。**仅预览登录页，请勿在第三方容器中输入管理密码或密钥。**

若出现 `Cannot autolaunch D-Bus without X11 $DISPLAY`，说明当前 Shell 没有图形显示环境。请在这里使用上面的 Carbonyl 命令。

### 在 Linux 桌面打开管理后台

已登录 Linux 图形桌面（如 XFCE）时，在桌面终端执行以下命令。

```bash
epiphany http://150.158.36.151:6501
```

如果 Ubuntu 提示找不到 `epiphany`，先执行 `sudo apt install -y epiphany-browser` 安装 GNOME Web。

### Linux 服务器检查

在 SSH 终端进入部署根目录。下面的命令检查容器状态，并从 `origin` 容器内部检查四个站点的 `/readyz`，不需要安装桌面或浏览器。

```sh
export APP_ENV=staging
sh Server/deploy/platform.sh ps
docker compose --env-file Server/deploy/.env.staging -f Server/deploy/compose.staging.yaml \
  exec -T origin node Server/deploy/health.mjs api && echo '四站内部检查通过'
```

内部检查不经过公网入口。要验证管理员访问路径，请在管理员电脑上打开后台，或在该电脑的 Linux 终端执行以下命令。示例 IP 需替换为实际公网地址。

```sh
curl -fsS --max-time 8 http://192.0.2.40:6501/readyz
```

四站的 `/readyz` 均可直接访问。管理操作、上传和审批仍需对应账号权限。

## 三种运行模式

| 模式 | 访问入口 | 数据与邮件 |
| --- | --- | --- |
| `development` 本地开发 | `http://127.0.0.1:6500` 至 `6503`，只监听回环 | 本机 PostgreSQL、开发数据目录、文件信箱 |
| `staging` 腾讯云 IP 内测 | `http://公网IPv4:6500` 至 `6503`，四站不限来源 IP | 独立的容器 PostgreSQL、游戏数据卷、内测邮箱和密码，无需域名、R2 或 Resend |
| `production` 正式生产 | 四个不同的 HTTPS 域名 | 外部 TLS PostgreSQL、私有 R2、Resend，详见[正式部署](#docker-部署) |

在仓库根目录执行。Linux 可用 [platform.sh](Server/deploy/platform.sh) 按 `APP_ENV` 选择模式。开发模式也可直接使用下方 pnpm 命令。三个模式的构建产物绑定不同地址，切换模式或修改服务器 IP 后需重新构建。

## 镜像发布与离线部署

**四站和联机默认先启动。** `optimizer` 单独构建和启停，只有它需要微软 Playwright 基础镜像。服务停用期间，创作者的试跑、优化任务排队，依赖试跑通过的发布流程需等服务恢复。已发布作品仍能游玩。

`APP_ENV` 选择内测或生产。配置文件的 `IMAGE_SOURCE` 选择服务器如何获取镜像。新部署建议使用同一版本的运行包和镜像，服务器无需检出源码。完整指令见 [P54 镜像交付手册](docs/P54_Image_Delivery.md)。

| IMAGE_SOURCE | `sh Server/deploy/platform.sh up` 的行为 |
| --- | --- |
| `build` | 在有源码、Buildx 和外网的机器本地构建，按需准备 Caddy 及内测 PostgreSQL |
| `tcr` | 先核对私网解析，再从指定仓库拉取本次需要的全部镜像，不在服务器编译 |
| `offline` | 仅使用已导入的镜像，缺少时直接退出 |

### 构建机

在安装了 Docker Buildx 的机器上，从干净检出的仓库根目录执行。Linux、macOS 或 Windows 的 WSL 可使用以下命令，目标为 Linux x86_64。内测地址和版本请替换成实际值。生产构建改用 `APP_ENV=production`、`IMAGE_TAG`、`PLAYER_HOST` 和 `GAME_HOST`，构建机无需生产凭证。

```sh
export APP_ENV=staging STAGING_TAG=r001 STAGING_IP=192.0.2.40
sh Server/deploy/platform.sh build
sh Server/deploy/platform.sh kit flipplay-runtime.tar.gz

# 选择离线交付，得到镜像包及对应 .manifest
sh Server/deploy/platform.sh save core core.tar.gz

# 或推送 TCR，先在腾讯云准备同名私有仓库
export TCR_REGISTRY=demo.tencentcloudcr.com TCR_NAMESPACE=flipplay
docker login "$TCR_REGISTRY"
sh Server/deploy/platform.sh push
```

### 服务器

将 `flipplay-runtime.tar.gz` 上传到服务器的部署目录并解压。已有部署先备份配置，同一台服务器沿用原来的 `.env.staging` 或 `.env`。运行包不含密钥或源码。

```sh
tar -xzf flipplay-runtime.tar.gz
export APP_ENV=staging
# 仅首次使用，替换为服务器公网 IP
sh Server/deploy/platform.sh init 192.0.2.40
```

在 `Server/deploy/.env.staging` 里将 `STAGING_TAG` 设为同一个 `r001`。正式生产按[下文](#docker-部署)准备 `Server/deploy/.env` 和匹配的 `IMAGE_TAG`。然后二选一。

- **离线**。设置 `IMAGE_SOURCE=offline`。把 `core.tar.gz` 和 `core.tar.gz.manifest` 一起放入部署目录，执行 `sh Server/deploy/platform.sh load core core.tar.gz`。
- **腾讯云 TCR**。按[腾讯云内网访问控制](https://cloud.tencent.com/document/product/1141/41838)连接 CVM 所在 VPC 并开启域名内网解析。设置 `IMAGE_SOURCE=tcr`、`TCR_REGISTRY`、`TCR_NAMESPACE`、`TCR_PRIVATE_IP`。最后一项填写 TCR 内网解析 IP。使用拉取账号执行 `docker login 实际仓库域名`。

```sh
sh Server/deploy/platform.sh check
sh Server/deploy/platform.sh up
sh Server/deploy/platform.sh ps
```

需要优化服务时，在构建机另行 `build optimizer`，再 `push optimizer` 或 `save optimizer optimizer.tar.gz`。离线服务器先 `load optimizer optimizer.tar.gz`。服务器执行 `sh Server/deploy/platform.sh up optimizer`，单独停用执行 `sh Server/deploy/platform.sh stop optimizer`。已备齐镜像时可随时用 `start` 或 `start optimizer`，不编译也不拉取。生产仍然需要外部数据库、存储、邮件及证书服务。

### 腾讯云公网 IP 内测

下面的命令适用于有源码并希望在 CVM 构建的环境。使用预构建镜像请按[镜像发布与离线部署](#镜像发布与离线部署)操作。安装 Docker Engine、Buildx、Compose v2、OpenSSL 和 awk。准备服务器公网 IPv4。四站网关不检查用户来源 IP，请按需配置安全组和主机防火墙的 TCP 6500 至 6503。不要开放数据库、优化服务和内部试跑端口。

```sh
# 用服务器的实际公网 IPv4 替换示例地址。
export APP_ENV=staging
sh Server/deploy/platform.sh init 192.0.2.40
sh Server/deploy/platform.sh check
sh Server/deploy/platform.sh up
sh Server/deploy/platform.sh ps
```

`init` 只需执行一次，生成私有文件 `Server/deploy/.env.staging` 和独立随机测试密钥。`up` 会构建镜像、初始化数据库、放入基础样例并等待服务就绪。启动后按[内测端口与登录](#内测端口与登录)访问四站。旧版的 `STAGING_CLIENT_IP` 和 `STAGING_ADMIN_IP` 可保留，新版网关已停止读取。

已部署 `ddef67a` 且只需更新网关时，同步最新代码后执行 `sudo env APP_ENV=staging sh Server/deploy/platform.sh gateway`。该命令复用现有网关镜像，不重建应用或迁移数据库。

### 从验证码版本升级

1. 备份内测数据库和 `Server/deploy/.env.staging`，保留原项目名和数据卷。已有服务器跳过 `init`。
2. 按[原镜像来源](#镜像发布与离线部署)准备新版核心镜像和匹配的运行文件，更新 `STAGING_TAG`。源码构建先更新源码，TCR 确认新标签已推送，离线部署先导入新版核心包。
3. 在部署根目录执行下列命令。新版 `migrate` 会应用 [0027-test-passwords.sql](Server/db/staging/0027-test-passwords.sql)。确认 `migrate` 显示 `Exited (0)`、`origin` 为 `healthy`。只重启旧容器或只替换 `origin` 会漏掉迁移。

```sh
export APP_ENV=staging
sh Server/deploy/platform.sh check &&
sh Server/deploy/platform.sh up &&
sh Server/deploy/platform.sh ps
```

旧账号在仍登录的电脑刷新玩家站，点「我的」设置一次密码。原设备已退出时，由管理员按[内测账号恢复步骤](docs/P53_Environments.md#从验证码版本升级)处理。正式环境继续使用邮箱验证码。

**HTTP 内测只使用虚构账号、测试密钥和可公开的样例。** HTTP 不提供传输加密。请在受控网络中测试，勿输入真实账号密码或生产凭证。WebGPU、Service Worker 和离线缓存等能力请转到可信 HTTPS 环境验收。详见[内测登录、切换 IP、停止服务和复测](docs/P53_Environments.md)。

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
export APP_ENV=production
sh Server/deploy/platform.sh check
sh Server/deploy/platform.sh up
sh Server/deploy/platform.sh ps
sh Server/deploy/platform.sh logs migrate origin-a origin-b realtime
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

上面的命令从 Caddy 容器读取四个域名。检查四站均返回 `{"ready":true}`，`migrate` 显示 `Exited (0)`，两个副本和联机容器均为 `healthy`。按需启动优化服务后再检查其健康状态。再用正式绑定验证邮件、上传试跑、发布、联机和手机端。回滚前核实当前数据库兼容性，恢复上一版配置和 `IMAGE_TAG`，在旧镜像仍保留的情况下执行 `sh Server/deploy/platform.sh start`，有独立优化服务时再执行 `sh Server/deploy/platform.sh start optimizer`。保留 Caddy 数据卷。详细操作与非容器入口见[部署手册](docs/P52_Deployment.md)。
