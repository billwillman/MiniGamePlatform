# P54 · 镜像构建、TCR 内网拉取和离线部署

[README 快速开始](../README.md#镜像发布与离线部署) · [环境和安全组](P53_Environments.md) · [正式部署和回滚](P52_Deployment.md)

## 选好环境，再选交付方式

全程从仓库根目录或运行包解压后的根目录执行 `sh Server/deploy/platform.sh`。`APP_ENV=development` 继续使用原来的 pnpm 命令。以下命令只用于 `staging` 和 `production`。

| 位置 | 需要准备 |
| --- | --- |
| 构建机或 CI | 源码、Docker Engine、Buildx 和外网。目标平台固定为 `linux/amd64`，使用 Linux 容器。Windows 推荐在 WSL 中运行 |
| CVM | Linux x86_64、Docker Engine、Compose v2、sh、awk、tar、gzip、sha256sum。内测初始化需 OpenSSL，内网解析检查需 getent。服务器只有运行包时无需 Node、pnpm、Git 或构建工具 |
| 公网 IP 测试 | `APP_ENV=staging`、`STAGING_IP`、`STAGING_TAG`。每版生成 `flipplay-ip-api`、`flipplay-ip-realtime`、`flipplay-ip-caddy`、`flipplay-ip-db`，另可选 `flipplay-ip-optimizer` |
| 生产 | `APP_ENV=production`、`PLAYER_HOST`、`GAME_HOST`、`IMAGE_TAG`。每版生成 `flipplay-api`、`flipplay-realtime`、`flipplay-caddy`，另可选 `flipplay-optimizer`。生产数据库在容器外 |

一个版本内各组件用同一个不可复用的标签，如 `r001`。测试和生产镜像名称不同。域名只填主机名，内测 IP 只填 IPv4。前端包含玩家及作品站地址，改地址要重新构建并换标签。启动前会检查应用镜像的平台和地址标签。镜像与运行包来自同一个提交。

## 命令对照

| 命令参数 | 做什么 |
| --- | --- |
| `kit runtime.tar.gz` | 打包启动脚本、清单、配置模板、Caddy 和沙箱策略，不含源码、真实 .env、镜像、数据和证书 |
| `build [core或optimizer]` | 本机 Buildx Bake 构建指定部分。默认 core。核心构建不需要 Playwright 浏览器镜像 |
| `push [core或optimizer]` | 将已构建的镜像推送到指定仓库。先登录，确认目标命名空间有写权限 |
| `pull [core或optimizer]` | 校验内网解析并拉取指定部分，保留本地版本标签，不启动服务 |
| `save core core.tar.gz` | 生成镜像包和 `core.tar.gz.manifest`，后者包含版本、目标、镜像 ID 和文件 SHA-256。亦支持 `.tar` |
| `load core core.tar.gz` | 先核对目标、版本、组件和校验和，再导入并核对各个镜像 ID。`optimizer` 也使用相同命令 |
| `up`、`up optimizer` | 按 `IMAGE_SOURCE` 获取指定部分并启动。`build` 在本机构建，`tcr` 从仓库拉取，`offline` 使用本地镜像 |
| `start`、`start optimizer` | 只使用已有镜像。Compose 启动时固定 `--pull never --no-build`，镜像缺失直接失败 |
| `stop optimizer`、`stop` | 独立停止优化服务，或停止整套服务。两者都不删除数据卷 |
| `check`、`ps`、`logs optimizer` | 检查配置、列出包含可选服务在内的容器、查看指定服务日志 |

## 1. 构建及准备运行包

构建机可以直接在未放置运行配置的干净仓库中执行下面的命令。只传公开地址、版本标签。若使用现有运行配置，shell 中的同名变量优先。

```sh
export APP_ENV=staging STAGING_TAG=r001 STAGING_IP=192.0.2.40
# 正式版本改用以下变量
# export APP_ENV=production IMAGE_TAG=r001 PLAYER_HOST=play.example.com GAME_HOST=games.example.com
p() { sh Server/deploy/platform.sh "$@"; }
p build
p kit runtime.tar.gz
```

仅首次构建或缺少本地缓存时需要下载基础镜像和依赖。核心版包含反向代理，内测版也携带 PostgreSQL。Playwright 较大，需要试跑时再单独执行 `p build optimizer`。API 和联机服务共享构建步骤。要刷新缓存的 Caddy 或 PostgreSQL 基础版本，先在构建机拉取清单中的对应版本，再使用新标签构建并测试。

已在有源码的机器上安装 Buildx 时也可以选择 `IMAGE_SOURCE=build`，配置就绪后直接执行 `p up`。这条路径仍需构建机出网。

## 2. 准备服务器

把运行包放进专用目录，解压后直接操作。已有环境请先备份配置并保留原来的 Compose 项目名、数据卷和配置。运行包没有密钥，禁止把真实 .env 和镜像包一起公开分发。

```sh
tar -xzf runtime.tar.gz
export APP_ENV=staging
p() { sh Server/deploy/platform.sh "$@"; }
# 仅首次初始化。示例地址依次替换成 CVM 公网 IP、测试者和管理员出口 IP
p init 192.0.2.40 192.0.2.41 192.0.2.42
```

在 `Server/deploy/.env.staging` 设置 `STAGING_TAG=r001` 和下文选择的 `IMAGE_SOURCE`。无源码的内测运行包初始化默认使用 offline。安全组和内测账号设置见 [P53](P53_Environments.md#3-内测账号与上传)。从旧版升级要用新版本标签部署核心服务，让迁移任务先建好内测密码表。仅重启旧镜像或只更新 `origin` 不会完成升级。生产环境不运行 init，改用 `APP_ENV=production` 和 `Server/deploy/.env`，填入 `IMAGE_TAG=r001` 及[四站生产配置](P52_Deployment.md)。

## 3A. TCR 企业版

1. 在 TCR 创建私有命名空间，按上表准备所选环境的同名镜像仓库。构建机使用写权限，部署机只需拉取权限。Docker 登录信息由宿主机管理，不写入项目文件。`docker login` 和运行脚本应使用同一系统账号。
2. 按[腾讯云内网访问控制](https://cloud.tencent.com/document/product/1141/41838)将实例接入 CVM 所在 VPC，记录**内网解析 IP**，并为所用实例域名开启自动解析或配置企业 DNS。若使用独立 VPC 域名，必须登录并配置那个域名。推送端与拉取端可使用同一个实例的不同访问域名。
3. 构建机推送，下面的主机名为示例。请确认允许构建机访问该实例。

```sh
export TCR_REGISTRY=demo.tencentcloudcr.com TCR_NAMESPACE=flipplay
docker login "$TCR_REGISTRY"
p push
# 另行构建后推送可选组件
# p push optimizer
```

4. 服务器在对应配置文件填写以下字段。域名不带协议和路径，命名空间只填一段。使用内网链路地址，勿填 CVM 的公网 IP。

```dotenv
IMAGE_SOURCE=tcr
TCR_REGISTRY=demo.tencentcloudcr.com
TCR_NAMESPACE=flipplay
TCR_PRIVATE_IP=10.0.0.20
```

```sh
docker login demo.tencentcloudcr.com
p check
p up
p ps
# 需要优化服务且它已推送时
# p up optimizer
```

脚本要求本机解析结果与配置的单个内网 IPv4 一致，解析错误直接中止。若使用代理、远程 Docker daemon 或自建 DNS，仍要从实际守护进程所在网络核对路由和 TCR 出站流量。脚本不会创建或修改云资源。不要关闭 TLS 验证。内网故障时保留已运行的容器，可用 `p start` 启动已缓存的同版本。

## 3B. 离线交付

构建机预留足够空间，同时容纳未压缩镜像与压缩文件。已有同名文件时命令会拒绝覆盖。

```sh
p save core core.tar.gz
# 需要时另行打包
# p save optimizer optimizer.tar.gz
```

通过可信通道复制 `runtime.tar.gz`、`core.tar.gz`、`core.tar.gz.manifest`。校验和用于发现传输损坏，不能证明发送者身份。镜像归档不包含数据库和用户作品备份。服务器设置 `IMAGE_SOURCE=offline` 后运行以下命令。

```sh
p check
p load core core.tar.gz
p up
p ps
# 收到优化服务归档和清单后
# p load optimizer optimizer.tar.gz
# p up optimizer
# p stop optimizer
```

服务器无需从公共仓库拉取镜像。生产站仍依赖实际 DNS、证书签发、数据库、对象存储和邮件服务。镜像离线分发与业务完全断网运行是两个不同的条件。

## 4. 可选优化服务和升级

[Compose profiles](https://docs.docker.com/compose/how-tos/profiles/) 将优化服务隔离。四个站点由同一套 HTTP 应用提供，启动时先完成迁移。确认四个 `/readyz` 可用，再启动优化服务。它在同一台主机独立启动，复用同一个项目网络和数据库，内测还共享作品卷。启动使用 `--no-deps`，不会重启站点、数据库、迁移或联机服务。跨主机拆分需要另行规划共享存储和访问路径。

优化服务未运行时，普通试跑和自动拆包任务会等待。关注积压与过期，恢复后检查任务状态，已失败任务使用创作者中心复测。生产上线前完成优化服务验收。升级时先停止旧版优化服务，再切换标签更新核心，最后启动匹配的优化服务。回滚时核对数据库兼容性，恢复上一版本运行包和配置，用旧镜像执行 `p start`。保留数据卷。

## 5. 独立验收

只在专用 Linux 测试机执行。命令会发布 6500 至 6503，创建 `flipplay-ip` 测试项目和本机回环地址。请先确认没有现存的同名项目、配置及端口占用。生产机不要执行这些命令。

```sh
# 在隔离测试机以有网络管理权限的用户准备保留地址
for last in 40 41 42 43; do ip addr add "192.0.2.$last/32" dev lo; done
export APP_ENV=staging STAGING_TAG=r54
p() { sh Server/deploy/platform.sh "$@"; }
p init 192.0.2.40 192.0.2.41 192.0.2.42
p build
p start
sh Server/tests/deployment/delivery.sh core
p save core release.tar
sh Server/tests/deployment/delivery.sh archive release.tar
p build optimizer
sh Server/tests/deployment/delivery.sh optimizer
```

[交付测试](../Server/tests/deployment/delivery.sh) 分别检查四站的就绪响应、地址错配、缺失镜像、损坏归档以及优化服务启停前后的容器 ID。还应在新目录解压运行包，沿用测试配置，在断开公网的机器上 `load`、`start` 并从白名单来源检查四个端口。私有仓库测试应先推送，再在空镜像库上拉取，核对版本和镜像 ID。正式生产清单另运行 `sh Server/tests/deployment/smoke.sh`，见 [P52 隔离复测](P52_Deployment.md#隔离复测)。

### 本轮验证记录

使用本机 Linux x86_64 虚拟机，Docker Engine 28.3.3、Compose 2.36.2 和 Buildx 0.24.0。版本号为测试环境记录。

- 内测核心 Bake 一次生成 API 和联机镜像，构建记录只有一次 TypeScript 和前端打包命令，没有拉取微软 Playwright 镜像。启动后四个站点均返回 200。
- 核心镜像 4 份，分别为 API、联机、Caddy 和 PostgreSQL。使用仅含 11 个运行文件的目录，断开虚拟机默认外网路由后完成镜像导入和启动，四个就绪请求均返回 200。传输截断、组件错配、前端地址不一致、优化镜像缺失都被拒绝。
- 使用本机专用 Docker Registry v2 验证带命名空间和版本的推送、拉取、启动，四个就绪请求均返回 200。故意设置不匹配的内网 IP 时在拉取前退出。测试未连接真实腾讯云，TCR 登录、权限、证书、私网 DNS、VPC 路由和流量仍待目标环境验证。
- 独立启动优化服务后 Chromium 沙箱和两条队列就绪。停止后四站继续返回 200，数据库、HTTP、联机、代理四个容器的 ID 未变。
- 第二套 Docker 存储初始镜像数为 0，从本机私有仓库拉取 4 个核心镜像后，逐一比对镜像 ID，全部与离线清单一致。
- 生产配置使用隔离的 TLS 数据库和本地 CA 验收。四站 HTTPS 都能分别访问两个副本，26 项迁移重复执行后数量不变。两个 WSS 分片升级成功，停掉一个副本后四站均由另一个接管，恢复后流量重新分配。未接入公网证书、真实 R2 或 Resend。
