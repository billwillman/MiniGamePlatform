# P52 四站容器部署与复测

[根目录快速部署](../README.md#docker-部署) · [Compose](../Server/deploy/compose.yaml) · [Dockerfile](../Server/deploy/Dockerfile) · [Caddyfile](../Server/deploy/Caddyfile) · [上传优化](P51_Creator_Optimization.md)

本文介绍 `production` 模式。只用公网 IPv4 内测请转到 [P53 三种运行模式](P53_Environments.md)，测试清单使用独立数据库和数据卷。

本方案在一台 Linux 主机上部署四站、两个 HTTP 副本、联机裁判和独立优化进程。PostgreSQL、R2、Resend 由部署方提供。单宿主机、Caddy 和联机入口都有单点故障风险。正式多机容灾、异地恢复、真机容量和灰度需要在目标环境另验。

部署更新见 [P54 镜像交付](P54_Image_Delivery.md)。四站和联机默认独立启动，优化服务使用单独的 Compose profile。服务器可以使用 TCR 内网或离线包完成部署，不需要拉取 Playwright 基础镜像或安装项目依赖。

## 腾讯云中国内地部署准备

### 开通顺序

1. **先核实业务资质。** 向腾讯云备案专员和属地主管部门说明平台提供第三方游戏上传、发布、在线游玩和联机，确认主体、ICP 备案及游戏类前置审批材料。按业务范围逐项核实作品上线要求。参阅[腾讯云前置审批说明](https://cloud.tencent.com/document/faq/243/36185)。
2. **再选地域与备案资源。** 用目标用户所在地的移动、电信、联通网络比较候选地域的延迟和下载速度。若用腾讯云 CVM 办理备案，按[备案云资源要求](https://cloud.tencent.com/document/product/243/18908)选择有公网 IP 的中国内地包年包月实例，购买时长含续费至少 3 个月，备案期间剩余有效期至少 1 个月。境内 CDN 接入需使用已备案域名，见[域名接入说明](https://cloud.tencent.com/document/faq/228/11202)。
3. **先在受控环境联调。** 配置四站 DNS、CVM 安全组、同地域 VPC 和数据库内网连接。只将 Caddy 的业务入口对公网开放，限制管理访问。在构建机验证依赖和基础镜像。使用预构建版本时，在服务器验证内网拉取或离线包导入。保留备份并做一次恢复演练。

### 首发资源预算

| 资源 | 初始建议 | 购买或放量前检查 |
| --- | --- | --- |
| [CVM](https://cloud.tencent.com/document/product/213/11518) | 1 台 x86_64 Linux，8 vCPU、16 GB 内存、100 GB SSD | 支持 Docker Compose 和 Chromium 用户命名空间沙箱。单机双副本仍共用一台宿主机 |
| [云 PostgreSQL](https://cloud.tencent.com/document/product/409/40429) | 17 版，2 核、4 GB、50 GB 起，优先高可用，打开自动备份 | 确认选定地域和规格可用。核实直连、TLS 主机名和 CA、可用连接数及 `pg_trgm` 扩展权限。先在空库验证迁移 |
| 公网和 DNS | 1 个公网 IP、1 个主域名、4 个站点子域名。出口按 100 Mbps 峰值起算 | 若每秒 5 次启动、每次回源 3 MiB，仅游戏内容就约 126 Mbps。按实测启动频率、缓存命中和回源字节调带宽，设置用量告警 |
| 独立优化服务 | 试运营先按现有容器的 2 CPU、3 GiB 内存限额预留 | 对公众开放上传前优先隔离试跑主机与网络，验证浏览器沙箱、出站限制、上传失败回退和原包保留 |

这些数值用于首发预算。下面的本机验收记录只覆盖功能，不能据此推算腾讯云并发人数。

### 腾讯云服务适配清单

运行当前版本时，先确认 R2、Resend 的网络可达性和数据处理方案是否满足上线要求。若要求全程使用腾讯云，须先完成以下工作。

| 目标 | 当前实现 | 切换前的验收条件 |
| --- | --- | --- |
| [私有 COS 桶](https://cloud.tencent.com/document/product/436/41284) | [存储实现](../Server/src/infrastructure/r2-store.ts) 固定 R2 域名与签名地域，[HTTP 入口](../Server/src/entries/staging.ts) 和[优化进程](../Server/deploy/optimization.mjs) 都依赖 R2 | 同步适配两端的存储配置、地域、桶名和签名。验证原包、草稿、发布、下架与优化失败回退。保持桶私有 |
| [邮件推送 SES](https://cloud.tencent.com/document/product/1288/51061) | [验证码发送](../Server/src/infrastructure/staging-mail.ts) 直接请求 Resend | 验证发信域名和地址，准备验证码模板。接入发送接口并检查国内邮箱送达、失败重试、限流与防重复发送 |
| [境内 CDN](https://cloud.tencent.com/document/product/228/3149) | [边缘缓存](../Server/deploy/edge.mjs) 依赖 Cloudflare Worker | 先加速带内容哈希的静态资源。游戏资源仍经作品域校验发布状态，验证下架即时失效后再扩大缓存范围。绕过登录、API、预览、票据和联机请求，核对 Brotli 与 WASM 响应头 |

腾讯云侧的开通、适配和压测尚未执行。准备好正式绑定后再走四站验收，增加国内移动网络首屏、连续切换游戏、验证码登录、双端入房和断线重连测试。密钥仅在部署环境注入。

## 入口和信任边界

| 组件 | 输入与就绪条件 | 部署约束 |
| --- | --- | --- |
| Caddy | 四个独立的小写 DNS 主机名，自动 HTTPS，持久化 `/data` 和 `/config` | 仅发布 TCP 80、443 和 UDP 443。保留原始 Host。不要向互联网开放容器网络或 Docker API |
| origin-a、origin-b | 同一 API 镜像，各自监听 5390 玩家、5391 运营、5392 作品、5393 创作者 | 每个入口独立按 Host 探测 `/readyz`。镜像内部检查全部四个端口。`/healthz` 只确认进程存活 |
| migrate | 使用 API 镜像运行 `--migrate`，只注入数据库连接 | 通过数据库 advisory lock 保护迁移，校验已执行脚本的摘要。迁移失败先查日志，禁止改旧 SQL 或跳过检查 |
| realtime | 内网 5394，两个子进程均完成数据库连接并注册端口才就绪 | 玩家域 `/api/v1/player/rooms/realtime?shard=0` 或 `1` 升级 WebSocket。保持单个入口，不能把同一房间随机分配到不同进程 |
| optimizer | 仅容器内 `127.0.0.1:5395/readyz`，探测沙箱启动和两条队列的轮询心跳 | 无外部端口。使用 `pwuser`、独立共享内存和 [Playwright seccomp 配置](../Server/deploy/worker/NOTICE.md)，不传运营或邮件密钥 |

迁移成功后启动应用，优化服务等首个 HTTP 副本就绪及入口启动后再运行。详见 [Compose 依赖条件](https://docs.docker.com/compose/how-tos/startup-order/)。Caddy 可先启动申请证书。`up --wait` 不代表证书签发、外部网络或业务流程已验收。放量前从站外请求四个 HTTPS 域，再从优化容器所在网络确认可以访问创作者和作品域。

## 发布前配置

1. 为四站分别设置 DNS，清理不可达的 AAAA 记录。入口前若使用 CDN，保留 HTTPS、Host、Origin、WebSocket Upgrade、SSE 和查询参数。禁止公开缓存登录、API、预览、带票据的 URL 和用户私有内容。运营域另加 VPN 或组织身份网关。不要让网关挡住内部健康检查。
2. 准备支持 `pg_trgm` 的 PostgreSQL 17 直连地址。连接串形如 `postgresql://USER:PASSWORD@db.example.com:5432/flipplay`。用户名、密码分别做 URL 编码，查询参数只接受 `sslmode`，服务仍强制校验证书和主机名。自签或私有根 CA 用部署机上的 Compose 覆盖文件给 `migrate`、两台 `origin`、`realtime`、`optimizer` 挂载同一个只读 CA 证书，并设置 `NODE_EXTRA_CA_CERTS=/ssl/db.crt`。不要挂载数据库私钥。生产库备份与恢复需先演练。
3. R2 使用私有桶、32 位小写十六进制账号标识、限定桶范围的访问密钥。邮件配置使用 Resend 已验证发件人。运营密钥为独立生成的 32 字节随机值的小写十六进制表示，两台 HTTP 实例一致。`P27_STAFF` 可留空。不要把密钥放到 `VITE_*`、镜像层、命令输出、截图或 Git 中。`compose config --quiet` 可避免打印展开后的环境。部署 shell 的同名变量会覆盖 env 文件，切换环境先核对。
4. 根目录执行 [README 步骤](../README.md#docker-部署)。每版保留镜像、对应版本的配置及源码。`origin-b` 和 `migrate` 复用 `origin-a` 构建的本地镜像。迁移只更新表结构，生产库不自动填充演示站内容。不要运行本机的 `--local` 或 `demo:p50` 启动器。
5. 试跑容器执行创作者提供的内容。宿主机需允许受限的用户命名空间，保持浏览器沙箱和非 root 用户。生产网络对优化服务限制出站，只允许必要的 DNS、数据库、R2、创作者和作品域，阻止无关内网及云元数据访问。Compose 的 CPU、内存、PID 和共享内存限制不替代网络策略。参见 [Playwright 容器要求](https://playwright.dev/docs/docker)。

## 代理和并发

- [Caddy 反向代理](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)轮询同一站点的两个目标，每 5 秒按正确 Host 探测一次，连续两次失败摘除，成功一次恢复。读请求仅为 GET、HEAD 配置重试匹配，禁止在外层为上传、登录和发布设置无条件重放。SSE 长连接不用代理缓存。创作者请求上限 64 MiB，对应当前 ZIP 接口。作品响应保留 Brotli、WASM MIME、ETag 和缓存语义。
- 可选的 [边缘 Worker](../Server/deploy/wrangler.toml) 已列出四个域名，需替换域名和 zone 后单独部署。默认使用双稳定副本，保持 `CANARY_PERCENT=0`。Caddy 剥离客户端的 `X-FlipPlay-Route`，没有第三台灰度实例。需要灰度时先配置可信入口、候选服务和回退验证。
- HTTP 默认每实例 `P9_POOL=8`、`P9_MAX_ACTIVE=128`，每台优化服务的两条队列各有 2 个数据库连接上限，两个裁判子进程各有 6 个。额外预留联机监听、迁移和运维连接。优化任务按数据库租约领取，扩容前观察队列等待、过期租约、数据库连接等待和机器可用内存。监测 429、503、长连接、P95/P99 和任务失败率。默认限额是起点，不构成容量承诺。
- 如需扩容 HTTP，增加具有唯一 `P9_INSTANCE` 的副本，并同步修改四组上游池及健康检查。独立扩容优化服务前按每实例 2 CPU、3 GiB 内存上限和 1 GiB 共享内存上限核算。联机入口进程重启会中断现有连接，发布前预留重连窗口。

## 验收与故障恢复

| 现象 | 检查与操作 |
| --- | --- |
| 启动阻塞 | `compose ps -a` 后检查 `compose logs --tail=60 migrate`。应正常退出 0。检查数据库证书链、直连地址、扩展权限和迁移摘要。修复后重跑启动命令 |
| 四站 502 或 503 | 核对 DNS、证书和容器日志，分别检查四站就绪响应与 `X-FlipPlay-Instance`。单节点异常先确认另一台健康，再摘除。构建地址不匹配时重新构建，禁止临时跳过 Origin 校验 |
| 联机断开 | 确认 WSS、玩家 Origin 和 shard 参数透传，检查 `compose logs realtime` 与子进程健康。双端实际入房、断网重连与结算需要真机复测 |
| 试跑失败或任务积压 | 查看 `sh Server/deploy/platform.sh logs optimizer` 和容器健康状态。检查 Chromium 沙箱、内存和出站网络。上传真实 Unity、Godot 包验证原包可用、优化版试跑以及失败回退。异常时可单独停止优化进程，保留原包与队列，排障后重启。健康检查失败需要告警和处理，进程仍在运行时 Docker 重启策略不会自动修复 |
| 版本回退 | 暂停写入并确认旧服务兼容当前 schema。切回已保存的旧配置、代理文件及镜像标签，确认旧版镜像还在本机后执行 `APP_ENV=production sh Server/deploy/platform.sh start`。按需单独启动同版优化服务。若迁移不兼容，先在隔离库恢复匹配的备份并核对对象版本，避免覆盖新写入。不要删除 Caddy 卷或在线回改历史 SQL |

不使用容器时，按 [Node 配置模板](../Server/deploy/.env.example) 注入变量，先设置两项公开构建地址并运行 `pnpm install --frozen-lockfile`、`pnpm run build:p50`。保留仓库的相对目录和生产依赖。依次运行 `node Server/dist-p50/staging.mjs --migrate`、每个副本的 `node Server/dist-p50/staging.mjs`、单例 `node Server/deploy/room-service.mjs` 和 `pnpm run worker:optimizer`。最后一项需要与锁文件匹配的 Chromium 和可用的沙箱。Caddy 的四个主机名变量和上游地址需另行提供。

## 隔离复测

```sh
# Linux 专用测试机，从仓库根目录运行，使用本地 Docker daemon、Compose v2.36.2、OpenSSL 和 curl
sh Server/tests/deployment/smoke.sh

# 可单独运行，Node.js 和 Caddy 2.10.2，支持通过 CADDY_BIN 指定二进制
node Server/tests/deployment/proxy.mjs
# 云服务契约模拟，需先安装工作区依赖
node Server/tests/p9-adapters.mjs
```

[容器测试](../Server/tests/deployment/) 使用随机 Compose 项目、回环动态端口、临时数据库证书、占位云配置与四个 `.localhost` 域名。测试覆盖文件只用于隔离环境。脚本退出时清理该项目的容器、测试卷和镜像标签。Caddy 的本地根证书只给当前请求使用。单独代理测试使用本机的模拟上游，验证响应字节、上传边界与路由。

## 本机验收记录

在 Windows 上使用临时 x86_64 Linux 虚拟机运行 Docker Engine 28.3.3、Compose 2.36.2、Caddy 2.10.2 和 PostgreSQL 17。测试库启用 TLS，四站使用 Caddy 本地 CA，客户端显式校验证书。另用 Compose 2.40.3 校验正式清单。测试结果不代表公网性能或真机容量。

| 检查 | 结果 |
| --- | --- |
| 配置与镜像 | 冻结安装、TypeScript 和四站构建通过。API、联机、优化三个目标均成功构建。正式清单只有 Caddy 发布端口，清空运营密钥时配置检查失败 |
| 空库部署 | 两次运行迁移后仍为 26 条。两个 HTTP 实例、双分片联机入口与优化服务均健康。沙箱 Chromium 版本为 `145.0.7632.6` |
| 域名与断点恢复 | 四站 HTTPS 就绪请求均命中两个副本。三个应用的首页标题和作品域存活检查通过。停止 A 后等待 12 秒，四站就绪请求均由 B 处理。恢复后玩家域再次命中 A、B |
| WebSocket | 玩家域两个分片都完成 HTTPS 升级并返回 101。该测试只验证握手，未使用真实玩家票据 |
| 代理边界 | 在真实 Caddy 和本地模拟源站上核对原始 Host、查询串、路由头清理、Brotli WASM 字节、ETag 和 Cache-Control。64 MiB 请求成功，多一个字节返回 413 |
| 优化镜像断网拆包 | 只读挂载两份实包，执行镜像内 `Common/Tools/engine-parts.mjs`。Unity WASM 7,091,369 字节拆为 2 片，输出 ZIP 1,830,752 字节。Godot WASM 9,360,738 字节拆为 2 片，输出 ZIP 2,026,491 字节。两份均通过逐片解压回读。这是单独的 WASM 分片包大小，不能作为整款游戏首屏流量 |
| 业务回归 | 本机 `node Server/tests/p51-optimizer.mjs` 使用实际 Unity 和 Godot Web 导出、两台 HTTP 实例、PostgreSQL 和本地对象存储，原版和优化版试跑、原包下载、失败回退与重试通过。12 次突发请求产生 1 个任务，4 次成功，8 次 503，退避后重试返回 200 |
| 外部依赖 | `p9-adapters.mjs` 用模拟响应验证 R2、邮件和边缘缓存。正式域名签发、真实云绑定、跨网联机和手机端需使用目标环境另验 |
