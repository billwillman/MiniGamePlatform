# P53 · 本地开发、腾讯云公网 IP 内测与正式生产

[镜像发布与离线部署](P54_Image_Delivery.md) · [回到快速部署](../README.md#三种运行模式) · [生产服务和回滚](P52_Deployment.md) · [并发与恢复](High_Concurrency.md)

在仓库根目录运行命令。统一入口 [platform.sh](../Server/deploy/platform.sh) 使用环境变量 `APP_ENV`，缺少或拼错模式会退出。Linux 服务器使用 Docker Engine、Compose v2 和 POSIX sh。开发机可以直接用 pnpm。

| APP_ENV | 配置和启动方式 | 数据流向 |
| --- | --- | --- |
| `development` | `APP_ENV=development sh Server/deploy/platform.sh up` | 只绑定 127.0.0.1，本机 PostgreSQL、游戏目录和文件信箱 |
| `staging` | [IP 内测清单](../Server/deploy/compose.staging.yaml) 和 `Server/deploy/.env.staging` | `flipplay-ip` 项目，一个 HTTP 副本、独立数据库、游戏卷和邮箱密码登录 |
| `production` | [正式清单](../Server/deploy/compose.yaml) 和 `Server/deploy/.env` | `flipplay` 项目，两个 HTTP 副本、外部 TLS PostgreSQL、私有 R2 和 Resend |

## 本地开发

按 [README](../README.md#运行本机演示) 准备 Node.js、pnpm、Chromium 和 PostgreSQL 工具。开发库用 `pnpm run p50`，完整演示站用 `pnpm run build:p50` 然后 `pnpm run demo:p50`。二者默认共用 6500 至 6503 端口。开发终端不要带生产的 `VITE_PLAYER_ORIGIN` 或 `VITE_GAME_ORIGIN`。Windows PowerShell 用 `$env:APP_ENV = 'development'` 选择模式。

## 腾讯云 CVM 无域名内测

仅用于授权人员的短期测试。HTTP 明文流量可能被读取或修改。请使用虚构账号、独立测试密钥和可以公开的游戏样例。不要复制生产库、用户信息或正式凭证。正式对外开放前按 [腾讯云上线清单](P52_Deployment.md#腾讯云中国内地部署准备) 核对业务条件。

### 1. 限制入口

为 Linux CVM 准备公网 IPv4。仅在 CVM 上构建时需要它能下载基础镜像和 pnpm 依赖。使用预构建版本时，按 [P54](P54_Image_Delivery.md) 准备 TCR 内网连接或离线包。安全组和主机防火墙都按下表限制来源。用测试设备实际的公网出口 IPv4，来源填写单地址 `/32`。服务端配置文件只写地址。

| TCP | 用途 | 允许来源 |
| --- | --- | --- |
| 6500 | 玩家站、联机 WebSocket 两个分片 | 测试者、管理员 |
| 6501 | 运营后台 | 管理员 |
| 6502 | 作品资源和预览 | 测试者、管理员 |
| 6503 | 创作者中心、上传 | 测试者、管理员 |

仅 Caddy 发布上表四个端口。5432、5390 至 5394、6510 等内部端口不对公网开放。SSH 按现有管理通道单独限制。[IP 入口](../Server/deploy/Caddyfile.staging) 按直接连接的来源判断，要求保留真实源地址。此模式不在 Caddy 前面叠加 CDN 或负载均衡。同一出口下的设备共享来源权限，运营操作仍需单独的测试密钥。

### 2. 一次性初始化与启动

以下示例假设在源码目录使用 Buildx 构建。使用预构建镜像时，初始化后先按 [P54](P54_Image_Delivery.md) 配置来源和版本，离线部署还需在启动前导入镜像。准备 OpenSSL、awk 和 Docker Compose v2。替换下面三个示例地址，依次填 CVM、测试者出口、管理员出口。同一人单独测试可以让后两个相同。

```sh
export APP_ENV=staging
sh Server/deploy/platform.sh init 192.0.2.40 192.0.2.41 192.0.2.42
sh Server/deploy/platform.sh check
sh Server/deploy/platform.sh up
sh Server/deploy/platform.sh ps
```

`init` 仅在配置不存在时创建权限受限的 `Server/deploy/.env.staging`，独立生成 `STAGING_DB_PASSWORD` 和 `STAGING_OPERATOR_KEY`。也可以参考[模板](../Server/deploy/staging.env.example) 手动配置。禁止提交配置文件或分享密钥。已有数据卷会沿用初始化的数据库密码，保留该文件。检查同名 shell 变量，Compose 优先读取 shell 中的值。

`check` 检查 Compose 配置。`up` 按 `IMAGE_SOURCE` 构建、拉取或使用已导入的核心镜像，迁移 `flipplay_test`、写入基础样例并等待启动。一次性 `migrate` 正常退出码为 0，常驻服务包括 db、origin、realtime 和 caddy。启动试跑和自动拆包请另行执行 `sh Server/deploy/platform.sh up optimizer`。独立优化服务使用沙箱 Chromium，通过容器内的 6510 读取试跑页和预览，不要求 CVM 从内部回连自己的公网地址。

从获准的手机或电脑打开 `http://服务器公网IPv4:6500/`。管理员可在自己的网络上依次检查四个端口的 `/readyz`。6502 用于游戏资源，检查时使用 `/readyz`，根路径没有独立首页。

### 更新内测管理员 IP

内测网关只允许一个管理员出口 IPv4。管理首页返回 403 时会显示网关实际看到的来源地址，管理 API 仍拒绝访问。旧版本可能只显示浏览器错误。核对管理员电脑的公网出口，确保它属于可信网络，在腾讯云安全组和防火墙中仅对该地址开放 TCP 6501。

在服务器部署根目录运行以下命令。将示例地址替换为管理员电脑的公网出口 IPv4。若当前用户无 Docker 权限，使用 `sudo sh`。

```sh
sh Server/deploy/admin-ip.sh 192.0.2.42
```

核对旧地址和新地址，输入 `y` 后才会替换 `STAGING_ADMIN_IP`。旧地址会失去管理入口，四站共用的 Caddy 会短暂重启。脚本复用本地网关镜像，不重建应用、不修改管理密钥、不改云安全组。启动或校验失败时尝试按原配置恢复网关。操作期间不要并行部署。

已经运行的旧版 IP 内测环境可单独复制 [admin-ip.sh](../Server/deploy/admin-ip.sh) 到同一目录使用。更新白名单后刷新管理页，依次点击「解锁管理 → 创作者 → 待审」。新版提示页需要更新网关配置，新版「审核创作者申请」按钮需要更新前端镜像。

### 3. 内测账号与上传

**仅 `APP_ENV=staging` 的 IP 版开放邮箱密码登录**。本地开发继续使用本机信箱，正式环境继续使用邮件验证码。运营后台仍使用运营密钥。内测邮箱仅用作账号名，不验证邮箱归属。HTTP 不加密密码或会话，请在受控网络中只使用虚构邮箱、专用测试密码和无敏感内容的样例。请勿复用邮箱或其他网站密码。参见 [OWASP 登录传输建议](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html#transmit-passwords-only-over-tls-or-other-strong-transport)。

1. 新账号在玩家站或创作者中心点「注册内测账号」。填写虚构邮箱和 12 至 128 个字符的内测密码，确认后注册并登录。邮箱去除首尾空白并统一小写，密码保持原样。
2. 手机和电脑各自在登录页填同一邮箱、密码即可。设备间无需配对或收验证码。两个站点共用账号，登录状态分别保存，有效期 7 天。单端退出保留其他会话。创作者权限仍需审核。
3. 手机换到蜂窝网络后打不开页面时，先确认实际出口在安全组和网关白名单内。无需为手机开放管理端口。

#### 从验证码版本升级

先备份内测数据库和 `.env.staging`，保留原项目名与数据卷。按 [P54](P54_Image_Delivery.md) 使用新版本标签重新构建或导入内测核心镜像并更新运行包，执行 `APP_ENV=staging sh Server/deploy/platform.sh up`。使用 TCR 或离线方式时先确认 `IMAGE_SOURCE` 设置正确。不要重新初始化，也不要只替换 `origin`。新迁移任务会先执行 [0027-test-passwords.sql](../Server/db/staging/0027-test-passwords.sql)。应用启动时检查迁移记录，正式版和本地版不包含此文件。旧信箱卷无需挂载或删除。

- **原设备仍在线**　刷新后点玩家站「我的」，或打开已登录的创作者中心，设置一次内测密码。沿用原玩家 ID、存档和创作者资料。其他设备用这个密码登录。
- **已退出所有设备或忘记密码**　由管理员确认测试账号归属后，在可信服务器终端重置。重复注册不会覆盖已有账号。以下命令只允许在内测容器执行，输入的密码不会进入命令行参数。重置后所有设备都要重新登录。

在实际内测部署目录用 Bash 执行，关闭终端录制和命令跟踪。不要在聊天或工单中传递密码。

```bash
(
  set +x
  set -e
  read -r -p '内测邮箱 ' email
  IFS= read -rs -p '新内测密码 ' password
  printf '\n'
  IFS= read -rs -p '再次输入 ' confirm
  printf '\n'
  [[ -n "$password" && "$password" = "$confirm" ]] || exit 1
  printf '%s\n%s\n' "$email" "$password" |
    docker compose --env-file Server/deploy/.env.staging -f Server/deploy/compose.staging.yaml \
      exec -T origin node Server/dist-p50/staging.mjs --reset-test-password
)
```

内测密码用 [Node.js 异步 scrypt](https://nodejs.org/api/crypto.html#cryptoscryptpassword-salt-keylen-options-callback) 处理。每个账号使用随机 16 字节盐，保存 32 字节派生值，参数为 [OWASP 列出的 32 MiB 配置](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt)（N=32768，r=8，p=3）。玩家站和创作者中心在同一内测进程共用 2 个并发名额。每分钟同一邮箱最多 10 次请求，进程合计最多 60 次。收到 429 时稍后再试，收到 503 时等待并发请求完成。该限制只适用于单实例内测。

确认已启动优化服务，再在 6503 登录并申请创作者，用 6501 和 `STAGING_OPERATOR_KEY` 审核，通过后上传 ZIP。验证原版试跑、优化版和原包下载。端口划分浏览器源，但 Cookie 不按端口隔离。这里采用不同的会话名称，运营和游戏资源入口移除上游 Cookie。不要把同一 IP 的其他端口交给不受信任的服务。

### 4. 换 IP 与停机

- 只换测试者或管理员网络时，更新安全组和 `.env.staging` 中对应的 `STAGING_CLIENT_IP` 或 `STAGING_ADMIN_IP`，执行 `APP_ENV=staging sh Server/deploy/platform.sh start` 让 Compose 更新入口。手机从 Wi-Fi 切到蜂窝网络可能改变出口 IP。
- 修改服务器公网 IP 时，更新 `STAGING_IP`。使用 TCR 或离线交付时先在构建机用新地址重新打包并切换版本，再执行 `APP_ENV=staging sh Server/deploy/platform.sh up`。玩家和资源地址编入前端，`start` 仅使用现有镜像。跨地址访问需重新登录。
- 遇到 403 先核对直接来源和管理员端口。连接超时时核对安全组、主机防火墙和服务状态。启动失败用 `APP_ENV=staging sh Server/deploy/platform.sh logs migrate origin optimizer` 查看最近日志。
- 测完执行 `APP_ENV=staging sh Server/deploy/platform.sh stop` 并撤销测试入站规则。停止保留数据卷。清理数据前先确认具体项目、卷和备份。

## HTTP 能力边界

- 分享链接和房间码共用复制逻辑。浏览器未提供 `navigator.clipboard` 时尝试复制选中文本，权限被拒绝或复制失败时提示手动复制。
- 公网 HTTP 下，浏览器可能缺少 [randomUUID](https://developer.mozilla.org/en-US/docs/Web/API/Crypto/randomUUID)。请求编号改用 [getRandomValues](https://developer.mozilla.org/en-US/docs/Web/API/Crypto/getRandomValues) 生成随机 UUID。测试站联机使用 WS，生产使用 WSS。
- IP 测试站根据 Accept-Encoding 发送 Brotli、gzip 或未压缩的引擎资源。仅此模式按需转码，解压上限每片 8 MiB，缓存按编码区分。上传的 ZIP 和优化分片保留原始字节。服务端仍按实际传输量和试跑结果决定是否接受优化版。
- 实测的 Godot 4.6 Web 导出在普通 HTTP 下访问 [audioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/audioWorklet) 会导致启动失败。平台为标准导出生成的启动页在非安全上下文缺少该接口时使用静音驱动。手写启动页或自带 `game.json` 的作品需自行处理兼容性。声音、[WebGPU](https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API) 和 [Service Worker](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API) 离线能力请在可信 HTTPS 和目标设备上验收。

## 正式生产

先停用 IP 内测入口。按 [生产部署说明](P52_Deployment.md) 准备四个不同的域名、TLS、外部 PostgreSQL、R2、Resend 和独立密钥。当前正式配置仍使用 R2 与 Resend，未连接腾讯云 COS 或 SES。根据[配置模板](../Server/deploy/compose.env.example) 创建 `Server/deploy/.env` 并限制读取权限。切换时使用全新的生产配置和镜像标签，独立验证数据库备份、恢复操作和告警。

```sh
export APP_ENV=production
sh Server/deploy/platform.sh check
sh Server/deploy/platform.sh up
sh Server/deploy/platform.sh ps
```

两个容器模式都支持 `check`、`build`、`up`、`start`、`ps`、`logs`、`stop`。`build` 只构建，`up` 按镜像来源获取并启动核心服务，`start` 仅使用已有匹配镜像。可选优化服务使用 `up optimizer`、`start optimizer`、`stop optimizer`。`kit`、`push`、`pull`、`save`、`load` 见 [P54](P54_Image_Delivery.md)。选择配置不会自动停掉另一套服务，也不会迁移内测卷。发布后按 [README](../README.md#3-验收与回滚) 检查四站和联机。运营入口需单独配置访问控制。

## 本机复测与范围

1. `node Server/tests/deployment/modes.mjs` 检查错误模式、地址冲突、HTTP 生产地址和内测数据库边界。
2. 按 [P51 实包准备](P51_Creator_Optimization.md#构建与复测) 准备 Unity 和 Godot Web 导出，在开发模式构建后运行 `node Server/tests/p51-optimizer.mjs`。保留输出的 `unity.zip` 和 `godot.zip`。
3. 用独立工作目录构建 IP 版，避免覆盖运行中的开发站。安装依赖和 Playwright Chromium，设置 `P9_PG_BIN` 为 PostgreSQL 17 工具目录，`CADDY_BIN` 为 Caddy 2.10.2 可执行文件路径。非 root 用户执行以下命令。

```sh
export APP_ENV=staging STAGING_IP=192.0.2.40
pnpm run build:p50
# 若只需四站和基础 ZIP 测试，可省略 IP_TEST_PACKS。
export IP_TEST_PACKS=/path/to/test-results/p51
node Server/tests/deployment/ip.mjs
```

[登录回归](../Server/tests/deployment/passwords.mjs) 验证桌面注册、手机视口登录、单设备退出、玩家和创作者会话隔离、旧账号首次设置、重置后退出及重复迁移。该测试使用回环地址、临时库和浏览器主机映射，实际页面保持 HTTP IPv4 来源，断言 `isSecureContext` 为 false。请确保本机 5394、5395、6500 至 6503、6510、26391 至 26394 和 26401 可用。完成后如复用该工作目录，重新执行 `APP_ENV=development pnpm run build:p50`。

4. Linux Docker 环境运行 `sh Server/tests/deployment/smoke.sh` 复测生产清单。只使用脚本生成的临时项目。外部存储和邮件供应商需另行验收。

| 本轮验证 | 实测结果 |
| --- | --- |
| 本地开发 | 构建、两款引擎的原版和优化版试跑、社区版、原包保留、优化失败回退均通过。12 个突发上传中 4 个成功、8 个收到 503，重试成功，同一包只产生 1 个任务 |
| IP 版浏览器 | 手机视口 390 × 844、游戏 iframe、分片 0 和 1 的 WS 握手、两站独立登录、创作者审核与上传通过。Unity 与 Godot 各生成 2 个分片，原 ZIP 下载逐字节一致 |
| IP 版 Linux Docker | 三类来源验证四个入口。测试者访问 6501 返回 403，管理员四站均可访问，未放行来源四站均为 403。验证初始化、重复初始化保护、迁移和独立优化服务 |
| 生产版 Linux Docker | 四域名 HTTPS、双副本、两路 WSS、26 项迁移和重复执行、单副本故障与恢复通过 |

Linux Docker 在本机虚拟机中运行，HTTPS 使用测试证书和隔离的 TLS 数据库。上述结果不覆盖腾讯云真实公网、安全组、手机真机、生产邮件投递或对象存储读写。内测吞吐量不能用于估算正式容量。
