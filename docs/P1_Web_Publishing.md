# P1 网页发布与验收

[技术路线](README.md) · [目录规范](Directory_Convention.md) · [P0 固定目录](P0_Local_Prototype.md)

本机的 P1 已经可以用网页上传 ZIP、预览、人工审核、发布、回滚和下架。玩家页和后台分别构建，游戏版本切换只更改服务端的发布指针。P0 继续使用 5173 和 5174，上传的游戏不会出现在 P0。

P2 保留这套发布流程，增加账号、存档、互动与运营功能。使用 [P2 启动说明](P2_Accounts_Operations.md) 中的 5190–5192 端口和独立数据目录。两套环境不会自动同步已上传游戏或运营凭据。发布高峰和缓存撤回的验收要求见 [高并发设计与容量验收](High_Concurrency.md)。

## 启动

在项目根目录使用 Node.js 20.18 或更高版本，按根目录锁文件安装依赖。Windows 可使用已有的 PowerShell 入口，脚本名沿用 P0，已支持 P1 命令。

```powershell
Set-Location -LiteralPath C:\MiniGamePlatform
.\Common\Tools\p0.ps1 install
.\Common\Tools\p0.ps1 p1
```

普通终端可使用 `pnpm install --frozen-lockfile` 和 `pnpm p1`。P1 首次启动会创建数据库，导入并发布仓库自带的三个样例。后续启动复用原数据，不会把已下架的样例自动恢复。前台服务用 Ctrl+C 停止。同一数据目录只运行一个服务进程。

| 地址 | 用途 |
|---|---|
| [运营后台](http://127.0.0.1:5181/) | 独立网页，默认只读，解锁后管理游戏和审核版本 |
| [玩家端](http://127.0.0.1:5180/) | 加载动态目录，也可[直接进入落日飞行](http://127.0.0.1:5180/?game=canvas-2d) |
| [公开目录](http://127.0.0.1:5180/api/v1/catalog) | 查看已上线游戏的版本号、清单和快照 ID |
| `127.0.0.1:5182` | 独立游戏来源，仅提供版本文件与限时预览，根路径不提供页面 |

端口可在启动前通过 `$env:P1_PORT='5300'` 调整，玩家、后台、分发分别使用起始端口、加一和加二。请使用 127.0.0.1 打开。服务只监听本机回环，不接收局域网请求。

## 亲手发布一个版本

1. 进入后台，点击 **解锁管理**。在文件选择器的文件名栏粘贴 `%LOCALAPPDATA%\MiniGamePlatform\P1\operator.key`，选择首次启动生成的文件。也支持拖放文件或粘贴密钥。自定义数据目录时，以服务启动日志中的文件位置为准。
2. 选择 **落日飞行**，点击 **上传游戏包**，选择 `C:\MiniGamePlatform\Server\dist\samples\canvas-2d-v2.zip`。原版 `canvas-2d.zip` 已经随种子导入，重复提交相同内容会返回已有版本。
3. 版本记录中找到待审核版本，点 **预览**，确认暮色配色、自动演示、接管操作和退出。预览时，玩家仍看到原版。
4. 选择 **审核发布**，人工确认后发布。刷新 5180 或切到别的游戏再切回来，标题变为“落日飞行 · 暮色”。已在运行的实例不会被强制替换。
5. 对 v1 点 **回滚**，重新进入玩家页核对标题和颜色。**下架游戏** 会从公开目录撤下该游戏，并拒绝新的游戏文件请求。管理页保留版本记录，可以重新上架。

发布其他游戏时用新的清单 ID。版本由同一游戏 ID 下的解包内容决定，修改 ZIP 时间戳或压缩方式不会产生新版本。先使用可审查的本地包。

## 游戏包要求

| 项目 | 本地 P1 规则 |
|---|---|
| ZIP | 原始 ZIP 请求体和解压总量各不超过 32 MiB，单文件不超过 8 MiB，含目录最多 500 个条目 |
| 根目录 | 必须有 `index.html`、`game.json`、`cover.png`，不要再套一层游戏目录 |
| 命名 | 路径最长 180 个字符。段首允许英文、数字、下划线或短横线，后续可含点。按大小写折叠查重，不允许加密、软链接和越界路径 |
| 文件类型 | 仅入口 HTML、JS、MJS、CSS、JSON、PNG、JPG、JPEG、WebP、OGG、MP3、WAV、WOFF2、WASM。扩展名许可不代表引擎运行兼容 |
| 入口和封面 | HTML 最多 256 KiB，使用带引号的相对路径引用包内 JS，静态检查 script、link、img 的直接引用。封面检查 PNG 头和尺寸，边长 1 至 4096 像素 |
| 运行 | 通过 [GameSdk](../Common/GameSdk/src/index.ts) 接受宿主握手、自动演示、接管、输入与暂停。包内资源使用相对 URL，脚本与样式使用外部文件 |

清单上限 16 KiB。参照 [清单校验](../Common/Contracts/src/manifest/v1/manifest.ts) 和 [Canvas 样例](../Client/Samples/canvas-2d/game.json)。`version` 表示清单协议版本，后台的 v1、v2 由平台分配。支持 `continue` 续玩和 `fresh` 重开。

```json
{
  "version": 1,
  "id": "canvas-2d",
  "title": "落日飞行",
  "genre": "休闲街机",
  "hint": "按住上升，松开下降，穿过金色光环。",
  "takeover": "continue",
  "accent": "#fa775e"
}
```

## 接口与状态

接口定义见 [公共契约](../Common/Contracts/src/api/v1/publishing.ts)，路由见 [HTTP 入口](../Server/src/entries/http.ts)。管理请求只在后台端口受理，均要求 `Authorization: Bearer <本机管理密钥>`。密钥保存在当前浏览器标签页的 sessionStorage，点击 **锁定管理** 可移除。请勿转发密钥或预览地址。

| 方法 | 路径 | 行为 |
|---|---|---|
| GET | `/api/v1/catalog` | 仅已上线版本，玩家端的 `/catalog.json` 返回同一份动态目录 |
| GET | `/api/v1/admin/games` | 游戏、版本历史、审核结果、当前指针和修订号 |
| POST | `/api/v1/admin/uploads` | `application/zip`，完成校验后返回 ID、版本、快照和去重结果 |
| POST | `/api/v1/admin/games/:id/:snapshot/preview` | 为单一快照签发 5 分钟有效的临时地址，服务重启后失效 |
| POST | `/api/v1/admin/games/:id/decision` | 提交 action、snapshot、revision，publish 另需 reviewed 为 true。rollback 只能选择曾经发布过的版本，unpublish 必须指向当前版本 |

- 玩家与后台预览复用 [GameSession](../Common/WebShared/src/runtime/game-session.ts) 和消息通道。iframe 只授予脚本执行能力，分发端附加 CSP，预览地址不携带管理凭据。
- [发布服务](../Server/src/modules/publishing/service.ts) 在事务中校验修订号、更新发布指针并写入变更记录。旧页面操作返回 409，请关闭弹窗并刷新后台再试。新草稿或校验失败不会替换线上版本。
- 目录、管理接口、预览响应均禁用缓存。发布资源按 `/games/<id>/<snapshot>/` 隔离，通过 ETag 重新验证。回滚或下架后，旧地址的新请求返回 404。已加载的实例继续使用内存中的文件，旧版延迟加载资源可能失败。离线设备无法实时撤回。
- 目录请求超时为 6 秒，游戏握手超时为 8 秒。错误页支持手动重试。上传请求超时后先刷新版本列表，重复上传相同包会复用原记录。

## 数据与构建

[本机入口](../Server/src/entries/local.ts) 使用 Node、Hono、Drizzle 和嵌入式 PGlite。默认数据根目录为 `%LOCALAPPDATA%\MiniGamePlatform\P1`，可用 `P1_DATA` 指向仓库外单独的本机目录。数据卷需支持硬链接。原始 ZIP 在 uploads 暂存，异步校验完成后移除，drafts 与 released 分区按摘要存储文件，postgres 保存关系数据和审核记录。表结构与变更分别见 [schema](../Server/db/schema/publishing.ts) 和 [迁移](../Server/db/migrations/0001-publishing.sql)。

| 命令 | 结果 |
|---|---|
| `pnpm build:admin` | 仅重建 Admin/dist，无需重建或发布玩家端 |
| `pnpm build:p1` | 类型检查、构建玩家端、后台、服务端和四个示例 ZIP |
| `pnpm start:p1` | 从现有构建启动，修改服务端代码后需重新构建并重启 |
| `pnpm check` | P0 契约和固定目录回归 |
| `pnpm test:p1` | 先完成 build:p1，测试使用 5230 至 5232 和系统临时目录下的独立数据 |

## 手机浏览器

玩家页和管理页沿用各自的网页入口。竖屏时，玩家可上下滑动换游戏，也可以点底部的四格按钮打开游戏列表。横屏时游戏区域铺满视口，游玩时保留退出按钮。旋转屏幕只调整容器和输入坐标，不重新挂载当前游戏。

管理页在窄屏上使用横向游戏卡片和分行版本记录。隔离预览在竖屏时将操作放在下方，横屏时将操作放在右侧。普通弹窗固定标题与操作区，中间内容可滚动。页面跟随动态视口和浏览器提供的安全区调整边距。

Chromium 模拟视口截图见[玩家首页](assets/p1/phone-player.png)、[游戏列表](assets/p1/phone-library.png)、[管理页](assets/p1/phone-admin.png)和[横屏预览](assets/p1/phone-preview.png)。本地端口只能在这台电脑访问，在手机输入 127.0.0.1 会指向手机自身。

## 本机验收与边界

2026-12-21 在 Windows 与 Chromium 下通过 P0 常规回归 9 项和 P1 集成测试 5 项。浏览器测试首次运行前可执行 `.\Common\Tools\p0.ps1 browsers`。

- [后台与玩家联调](../Admin/tests/publishing.spec.ts) 覆盖从网页上传同一新游戏的两版 ZIP，模拟手机触控和桌面接管，比较版本 URL，确认旧局保留、切回读新版、回滚、下架、重启后状态恢复。
- 同一测试文件对目录请求注入延迟，验证超过 6 秒后点击重试可继续。
- [两项移动端测试](../Admin/tests/mobile.spec.ts) 覆盖 320×568、375×812、390×844、430×932 及四种横屏尺寸。用 Chromium 模拟触控和不同安全边距，检查玩家换游、旋转后保留当局，以及后台解锁、上传、预览与退出。
- [服务测试](../Server/tests/publishing.spec.ts) 覆盖未授权拒绝、损坏包、缺文件、清单异常、重复文件、超限、草稿不可公开访问、审核确认、并发冲突、ETag 和下架后拒绝旧请求。

当前是单机单运营密钥模式，异步校验在同一进程内执行，上传请求等待结果。静态校验不覆盖全部动态依赖、完整图片解码和游戏行为，需人工预览。尚未做真机、线上压测、多用户权限、独立任务队列、存储回收或 CDN 撤回验证。上线前还需接入正式身份系统、云端存储与数据库、独立分发域和资源配额。
