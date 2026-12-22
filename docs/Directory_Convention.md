# MiniGamePlatform 目录规范

部署所需的两份演示站发行包和 SHA-256 清单位于 [Client/Samples/releases/](../Client/Samples/releases/)。入库范围为 Godot 的 `moonhop.zip` 和 Cocos 的 `pulse.zip`。保留包内许可。更新时用已通过试跑的版本替换并同步校验清单。原始引擎导出、编译中间文件和试跑缓存继续放在 `test-results/`。

[镜像交付](P54_Image_Delivery.md) 使用 `Server/deploy/platform.sh` 和 `images.sh`。构建目标集中在 `docker-bake.hcl`，验收脚本为 `Server/tests/deployment/delivery.sh`。本地生成的运行包、镜像和校验清单放在 `test-results/` 或工作区外，不提交。发布包只包含明确列出的配置模板和运行文件。

[三种运行模式](P53_Environments.md) 的入口为 `Server/deploy/platform.sh`。`environment.mjs` 统一校验构建与运行环境。`compose.staging.yaml`、`Caddyfile.staging` 和 `staging.env.example` 仅用于 IP 内测。正式清单使用 `compose.yaml` 和 `Caddyfile`。测试脚本在 `Server/tests/deployment/`。

当前四站的 [Docker、Caddy 与独立服务](P52_Deployment.md) 归 `Server/deploy/`。`compose.env.example` 面向 Compose，`.env.example` 面向直接运行 Node。优化容器的依赖清单、Chromium 沙箱配置及上游声明归 `Server/deploy/worker/`。容器、代理复测和临时数据库覆盖配置归 `Server/tests/deployment/`。密钥、测试证书、部署机配置和数据卷留在仓库外。

[创作者自动优化](P51_Creator_Optimization.md) 沿用现有分层。上传、状态与下载在 `Client/Creator/src/`，版本状态契约在 `Common/Contracts/src/api/v1/`。通用拆包器在 `Common/Tools/`。入口识别和版本事务在 `Server/src/modules/publishing/`，存储在 `Server/src/infrastructure/`，路由和打包入口在 `Server/src/entries/`，迁移使用 `Server/db/migrations/0026-optimization.sql`。独立服务在 `Server/deploy/`，实包验收在 `Server/tests/p51-optimizer.mjs`。本地 ZIP 和完整报告放 `test-results/p51/`，核对过的截图和数据放 `docs/assets/p51/`。

[技术路线](README.md) · 适用于玩家端、创作者中心、运营后台、游戏 SDK 和服务端

项目根目录下已有 `Client/`、`Admin/`、`Common/`、`Server/` 和 `docs/`。运营后台前端以 `Admin/` 为应用根目录，与玩家端独立构建和部署。下文展示完整规划，按需创建路径。已启用的入口见 [P0 本地运行与验收](P0_Local_Prototype.md)、[P1 网页发布与验收](P1_Web_Publishing.md)、[P2 账号与运营](P2_Accounts_Operations.md)、[P3 连续切换与资源分发](P3_Preload_Delivery.md)、[P4 游戏库与搜索](P4_Library_Search.md)、[P5 游戏渲染与兼容性](P5_Graphics.md)、[P6 最近玩过与快速续玩](P6_Recent_Play.md)、[P7 限时挑战榜](P7_Leaderboard.md)、[P8 战绩与成就](P8_Career.md)、[P9 双实例预发布](P9_Staging.md) 和 [P10 设备与上线评审](P10_Release.md)。每阶段同步复核 [高并发设计与容量验收](High_Concurrency.md)。

[P11–P18 本地联调](P11_P18_Integration.md)使用 `dist-p18/` 隔离三套 Web 应用与 API 的输出。游戏样例仍复用各自的 `dist/`，引擎桥输出到 `Common/GameSdk/dist/`。

[P20 许愿广场与评审](P20_Wishes_Release.md)使用 `dist-p20/`，生成报告放在 `test-results/p20/`。文档只保存筛选过的模拟截图和统计，开发信箱、凭据和数据库放在工作区之外。

[P19 联机集成版](P19_Multiplayer.md)基于 P20 的界面与服务，独立输出到 `dist-p19/`。本机数据在 `%LOCALAPPDATA%\MiniGamePlatform\P19`，验收产物在 `test-results/p19/`。

[P28 上线复核](P28_Release.md)沿用同一份应用与游戏包。构建标识抽到 `Common/Tools/p10-build.mjs`，复核、现场记录与离线报告归 `Common/Tools/p28*.mjs`。验收规则和空白模板在 `Server/deploy/p28-*.json`，热点、故障恢复与复核测试在 `Server/tests/p28-*.mjs`，移动端游戏与离线报告检查在 `Client/Player/tests/integration/p28-*.mjs`。本机基线、演练和报告进入 `test-results/p28/`，只将核对过的脱敏记录放到 `docs/assets/p28/`。真机与值班原始资料留在工作区外。处置流程见[值班手册](P28_OnCall.md)。

[P27 集成](P27_Integration.md)的三个前端和 API 各自构建到 `dist-p27/`。不改变旧版目录。`Server/dist-p27/samples/` 保存本地构建的上传包。引擎临时工程与测试写入 `test-results/p27/`，联机专项截图沿用 `test-results/p25/`。文档证据选取到 `docs/assets/p27/`。开发库和演示库分开，位于工作区外的 `%LOCALAPPDATA%\MiniGamePlatform\P27` 和 `P27-Showcase`。

## P40–P50 集成版

[启动、复测与外部条件](P40_P50_Integration.md)。三套站点和服务分别构建到 `dist-p50/`，避免覆盖 P39 对照。开发库使用 `%LOCALAPPDATA%\MiniGamePlatform\P50`，本机演示另用 `P50-Showcase`。数据库迁移依次为 `0023-identity.sql`、`0024-creator.sql`、`0025-games.sql`。运营后台仍独立在 `Admin/`。

| 工作 | 文件归属 |
|---|---|
| P40 连续游玩、渲染、引擎 | `Client/Player/tests/integration/`、`Client/Samples/`、`Server/tests/p40-*.mjs`。Godot 源码、编译产物、证据留在 `test-results/p40/` |
| P41、P46、P47 联测、发布和运营 | `Client/Creator/src/`、`Admin/src/`、`Server/src/modules/` 与 `Server/tests/p41-creator.mjs` |
| P42、P43、P45 身份、好友和离线 | `Client/Player/src/`、`Server/src/`、`Server/tests/p42-identity.mjs` |
| P44、P48 游戏服务 | `Common/Contracts/`、`Common/GameSdk/`、`Server/deploy/realtime.mjs`、`Server/tests/p48-recovery.mjs` |
| P49 模拟联调 | `Common/WebShared/src/runtime/device-bridge.ts`、`Client/Player/src/features/device-lab.ts`、`Server/tests/p49-native.mjs` |
| P50 独立引擎与验收 | Unity 样例在 `Client/Samples/engines/unity/probe/`，工具在 `Common/Tools/p50*.mjs`。临时导出工程、压测与模拟输出在 `test-results/p50/`。可公开的本机测试摘要与截图选入 `docs/assets/p50/` |

[引擎拆包工具](Engine_Parts.md)的入口是 `Common/Tools/engine-parts.mjs`，页面、浏览器脚本和测试放在 `Common/Tools/engine-parts/`。网页工具和创作者站分别启动，验证输出进入 `test-results/p50/parts/`。

## P29–P39 集成版

[运行入口及验收](P29_P39_Integration.md)。三套前端和 API 独立输出到各自的 `dist-p39/`。`Server/dist-p39/samples/` 放上传包，`referee.mjs` 与 API 入口并列。`Common/GameSdk/dist/` 和单个游戏的构建目录仍由工具复用。历史应用产物放在 `dist-p27/`，做对照前勿重建历史版本。开发库在 `%LOCALAPPDATA%\MiniGamePlatform\P39`，演示库在旁边的 `P39-Showcase`。

| 工作 | 源文件与产物约定 |
|---|---|
| 画面与触控性能 | `Client/Player/src/ui/`、`Client/Samples/webgl/`、`Common/GameSdk/src/graphics/`。浏览器测量在 `Client/Player/tests/integration/p29-perf.mjs` |
| 轻量引擎与首屏 | `Common/Tools/p30-template.py`、`p21-sample.mjs`、`Client/Samples/moonhop/`、`Server/deploy/trials.mjs` 及 `Server/src/modules/publishing/`。引擎源码副本、编译缓存及试跑证据只进 `test-results/p30/` |
| 三站产品 | 玩家站、创作中心、运营站各自维护视图，公用文案和报告在 `Common/WebShared/src/`。平台契约在 `Common/Contracts/src/`，设备和联机桥在 `Common/GameSdk/src/` |
| 实时联机 | `Client/Samples/comet/`、`Common/Tools/p37-build.mjs`、`Server/deploy/realtime.mjs`、`Server/src/modules/rooms/`。专项截图在 `test-results/p37/` |
| 本地提醒、配对和缓存 | `Client/Player/src/features/pair-play.*`、`Client/Player/src/cache/alert-worker.js`、`Server/src/entries/peers.ts`、`Server/src/infrastructure/local-alerts.ts`、`Server/src/modules/catalog/directory.ts` |
| 数据迁移 | `Server/db/migrations/0020-product.sql`、`0021-realtime.sql`、`0022-local-services.sql` 按序执行 |
| 本机验收 | `Common/Tools/p39.mjs` 串联 `Server/tests/` 和玩家端集成测试。记录写 `test-results/p39/`，文档用 `docs/assets/p39/` 保存核过的截图和汇总，不收集开发信箱、账号凭据或数据库 |

## 1. 新文件放在哪里

| 要做的事 | 首选路径 | 职责 |
|---|---|---|
| 游戏包接入和引擎工程 | `Client/Samples/{skyline,moonhop,pulse,rally}/`、`Common/Tools/p21-*`、`p24-*`、`p25-*` | 原始工程、演示包生成和兼容验证 |
| 能力与联机协议 | `Common/Contracts/src/`、`Common/GameSdk/src/{device,multiplayer}.ts`、`Common/WebShared/src/` | 宿主和作品共享类型，设备与联机桥，复用报告展示 |
| 创作者和运营 | `Client/Creator/src/{trial,studio}.ts`、`Admin/src/features/{review,staff,work-reports}.ts` | 网页试跑、版本报告、看板、媒体与社区审核 |
| 分享和弱网 | `Client/Player/src/features/`、`Client/Player/src/cache/authorized.ts` | 社区页、触控、关注、愿望、断网恢复和授权缓存 |
| 发布与后台任务 | `Server/src/entries/studio.ts`、`Server/deploy/{trials,showcase}.mjs` | API 与本地调度、演示数据分离 |
| P21–P27 表结构和回归 | `Server/db/migrations/0016–0019`、`Server/tests/`、`Common/Tools/p10.mjs` | 按序升级，先跑功能和联机，再做单独负载评审 |
| 联机大厅、对战、观战 | `Client/Player/src/features/rooms.ts`、`rooms.css`、`room-sync.ts` | 玩家站按需加载，界面与版本同步分离 |
| 房间协议与服务端裁判 | `Common/Contracts/src/api/v1/rooms.ts`、`Server/src/entries/rooms.ts`、`Server/src/modules/rooms/` | 共用协议、接口、匹配事务和四连规则 |
| 联机跨进程通知 | `Server/src/infrastructure/room-events.ts` | PostgreSQL 订阅与同房间 SSE 通知 |
| 许愿与审核 | `Client/Player/src/features/wishes.ts`、`Admin/src/features/wishes.ts` | 玩家提交与投票、运营队列与审核反馈，样式各自放在同目录 |
| 许愿服务 | `Server/src/entries/wishes.ts`、`Server/src/modules/wishes/` | HTTP 路由与业务事务分开，契约归 `Common/Contracts/src/api/v1/wishes.ts` |
| 平台语言 | `Common/WebShared/src/i18n/` | 语言设置、共用文案和语言切换样式，用户内容保留原文 |
| 创作者中心 | `Client/Creator/src/` | 审核通过后的独立登录、上传、版本对比、预览和分享 |
| 好友试玩 | `Client/Creator/invite/` | 复用预览组件，独立构建到玩家站 `/playtest/`，仅使用邀请授权的接口 |
| 作者审批、作品推荐、举报与分析 | `Admin/src/features/` | 仅运营站使用，创作者不持有运营凭据 |
| 玩家资料、发现、社区与推荐偏好 | `Client/Player/src/features/` | 个人页、创作者申请、社交和偏好交互，社交与游戏榜单各自管理 |
| 离线页和缓存 | `Client/Player/playback.html`、`Client/Player/src/cache/`、`Common/Tools/offline.mjs` | 仅打包许可的内置游戏并生成离线页面清单 |
| 平台能力与服务端接口 | `Common/Contracts/src/api/v1/`、`Server/src/entries/`、`Server/src/modules/` | 契约、路由、账号、发布、社交、SDK 和推荐逻辑 |
| 选中、滑动、回看游戏卡片 | `Client/Player/src/feed/` | 手势、卡片窗口、封面和焦点 |
| 登录、收藏、评论和玩家接口 | `Client/Player/src/features/` | 玩家交互、账号切换及网络请求 |
| 按游戏与账号同步存档和游玩时长 | `Client/Player/src/bridge/progress.ts` | 管理游玩记录、串行提交和读写失败恢复 |
| 搜索、分页与跨页选择 | `Client/Player/src/feed/directory.ts` 与相邻样式 | 搜索防抖、页码、筛选、历史游标及手机弹窗布局 |
| 最近玩过与快速续玩 | `Client/Player/src/features/recent.ts` 和相邻样式 | 游客列表、账号记录、手机交互与启动前检查。读取存档仍由 `bridge/progress.ts` 负责 |
| 维护账号最近记录 | `Server/src/modules/feed/recent.ts` 与 `Server/db/migrations/0005-recent.sql` | 按账号和游戏更新最近开局，联查在架版本，按修订移除 |
| 玩家端挑战入口和结算 | `Client/Player/src/features/challenge.ts` 与相邻样式 | 管理练习、倒计时显示、个人最佳、提交与重试。后台版本提示归 `Admin/src/features/console.ts` |
| 接入限时模式 | `Client/Samples/*/game.json`、`Common/Contracts/src/`、`Common/WebShared/src/runtime/`、`Common/GameSdk/src/` | 清单声明规则，公共契约定义消息，宿主发起新局，SDK 只推进游戏时间 |
| 处理挑战与最佳成绩 | `Server/src/modules/leaderboard/challenge.ts`、`Server/db/migrations/0006-challenge.sql` | 核对在架快照、事务结算、个人成绩和前 20 名。入口并发预算在 `entries/player.ts`，过期清理在 `infrastructure/expiry.ts` |
| 战绩与成就 | `Client/Player/src/features/career.ts` 和相邻样式、`Common/Contracts/src/api/v1/career.ts` | 账号和挑战榜共用战绩面板，成就规则、数据结构与校验由公共契约维护 |
| 按账号更新战绩 | `Server/src/modules/leaderboard/career.ts`、`Server/db/migrations/0007-career.sql` | 复用挑战结算事务，维护累计值及最近挑战的游戏，独立限制查询并发 |
| 检索已发布游戏 | `Server/src/modules/catalog/` | 按发布修订号查分页、校验游标和复用查询结果 |
| 挂载游戏、接管、暂停和销毁 | `Common/WebShared/src/runtime/` | 玩家页和后台预览共用同一个游戏容器实现 |
| 选择渲染方式与显示实际结果 | `Client/Player/src/features/graphics.ts` 与相邻样式 | 管理偏好、设置弹窗与演示可见区域 |
| 选择后端、超时回退、资源释放 | `Common/GameSdk/src/graphics/` | SDK 只处理画布生命周期，渲染工厂由单款游戏提供 |
| 编写赛道着色器与兼容画面 | `Client/Samples/webgl/src/rendering/` | WGSL、GLSL、Canvas 2D 与各自的设备资源 |
| 给游戏发消息、处理迟到回调 | `Common/WebShared/src/bridge/` | 共用握手和会话校验，玩家专属能力仍归玩家端 |
| 调度预热、预取和资源回收 | `Client/Player/src/preload/`、`cache/` | 前者决定何时取，后者负责存、读和淘汰 |
| 上传游戏、预览版本、审核和回滚 | `Admin/src/features/` | 运营人员使用的界面，操作请求交给服务端授权和执行 |
| 维护玩家端与后台共用的浏览器代码 | `Common/WebShared/src/` | 两端已复用的组件、主题和 HTTP 客户端 |
| 定义跨端数据结构和校验规则 | `Common/Contracts/src/` | 按 HTTP 接口、游戏消息、发布清单分别管理 |
| 提供游戏开发者调用的接口 | `Common/GameSdk/src/` | 游戏侧接入和事件回调 |
| 处理发布、存档、账号及信息流排序 | `Server/src/modules/` | 服务端业务规则与授权 |
| 已发布文件分发与缓存 | `Server/src/infrastructure/release-cache.ts` | 合并文件读取、缓存预算和淘汰。发布指针检查与目录失效归 `Server/src/modules/publishing/` |
| 并发控制与过期清理 | `Server/src/infrastructure/` | 通用入口预算与清理任务，具体路由分组放在 `entries/` |
| 并发正确性与故障恢复验证 | `Server/tests/concurrency.spec.ts` | 重复事件、同槽竞争、重启和过载恢复 |
| 管理数据库变更 | `Server/db/` | 表结构、迁移和本地测试数据 |
| 保存架构、协议说明和验收记录 | `docs/` | 以文档组织决策和复核依据 |

## 2. 规划目录树

```text
MiniGamePlatform/
├── package.json                   工作区命令、构建工具和测试依赖
├── pnpm-workspace.yaml            活跃应用和公共包
├── pnpm-lock.yaml                 锁定依赖版本
├── tsconfig.json                  TypeScript 公共检查配置
├── playwright.config.ts           本地浏览器验收配置
├── playwright.p1.config.ts        发布链路验收
├── playwright.p2.config.ts        账号、运营与并发验收
├── playwright.p3.config.ts        连续切换、移动端与资源分发验收
├── playwright.p4.config.ts        大列表、搜索与发布一致性验收
├── playwright.p5.config.ts        图形兼容性与故障切换验收
├── playwright.p6.config.ts        最近玩过与续玩验收
├── playwright.p7.config.ts        挑战榜与此前阶段的集成验收
├── playwright.p8.config.ts        战绩与成就及此前阶段的集成验收
├── Client/
│   ├── Creator/                   独立创作者应用，含 index.html 与 src/
│   ├── Player/                    玩家端网页
│   │   ├── index.html
│   │   ├── playback.html          社区分享与离线游玩
│   │   ├── public/                随外壳原样分发的公开文件
│   │   ├── src/
│   │   │   ├── main.ts            组装依赖、启动网页
│   │   │   ├── feed/              信息流、手势、卡片
│   │   │   ├── runtime/           游戏容器、接管、生命周期
│   │   │   ├── bridge/            宿主侧消息收发
│   │   │   ├── preload/           预热与文件预取调度
│   │   │   ├── cache/             资源缓存、离线策略、Service Worker 源码
│   │   │   ├── audio/             音频焦点、静音与解锁
│   │   │   ├── features/          账号、收藏、历史、挑战、战绩与成就等玩家功能
│   │   │   └── ui/                玩家端内部复用的界面组件与样式
│   │   └── tests/                 玩家端集成及浏览器测试
│   └── Samples/                   独立的游戏接入样例
│       ├── canvas-2d/
│       ├── webgl/                 霓虹疾驰，src/rendering/ 存放渲染实现
│       └── rhythm/
├── Admin/                         运营后台前端，独立构建和部署
│   ├── index.html
│   ├── src/
│   │   ├── main.ts                后台启动入口
│   │   └── features/              上传、隔离预览、审核、版本管理和运营统计
│   └── tests/                     后台集成及浏览器测试
├── Common/
│   ├── Contracts/src/
│   │   ├── api/v1/                网页与服务端的请求、响应和错误定义
│   │   ├── bridge/v1/             宿主与游戏间的消息和能力声明
│   │   └── manifest/v1/           game.json 结构和字段校验
│   ├── GameSdk/src/               供单款游戏集成的 SDK
│   │   └── graphics/              可选的画布切换与释放逻辑
│   ├── WebShared/src/             三站复用的语言设置及前端运行时工具
│   └── Tools/                     开发期共用的检查及辅助工具
├── Server/
│   ├── src/
│   │   ├── entries/               HTTP API、游戏资源分发、异步任务入口
│   │   ├── modules/               按业务划分的模块，挑战榜归 leaderboard/
│   │   └── infrastructure/        数据库、对象存储、邮件和队列适配
│   ├── db/
│   │   ├── schema/                表、关系与索引定义
│   │   ├── migrations/            按执行顺序保存的迁移文件
│   │   └── seeds/                 本地开发和测试用样例数据
│   ├── deploy/                    双实例与灰度启动器、云配置、边缘缓存及验收预算
│   └── tests/                     接口、存储集成及发布流程测试
└── docs/
    ├── README.md                  技术路线与文档入口
    ├── Directory_Convention.md    本规范
    ├── P0_Local_Prototype.md      P0 启动与验收
    ├── P1_Web_Publishing.md       P1 启动、游戏包规范、接口及验收
    ├── P2_Accounts_Operations.md  P2 启动、账号、互动、运营与手机端验收
    ├── P3_Preload_Delivery.md     P3 预载、弱网策略和分发验收
    ├── P4_Library_Search.md       P4 游戏库、手机端与渲染能力实测
    ├── P5_Graphics.md             P5 游戏渲染、设备丢失与兼容性
    ├── P6_Recent_Play.md          P6 游玩历史、快速续玩与并发验收
    ├── P7_Leaderboard.md          P7 挑战规则、榜单接口与验收
    ├── P8_Career.md               P8 战绩、成就与并发验证
    ├── P9_Staging.md              P9 双实例、监控、备份与恢复
    ├── P11_P20_Roadmap.md         后续阶段计划和验收条件
    ├── P11_P18_Integration.md     P11 至 P18 运行与验收
    ├── P19_Multiplayer.md         联机房间、规则、恢复与集成验收
    ├── assets/p19/                双人对战、横竖屏截图及验收数据
    ├── P20_Wishes_Release.md      许愿、多语言与平台发布验收
    ├── assets/p20/                模拟截图、评审报告和统计
    ├── assets/p18/                桌面与模拟手机截图
    ├── P10_Release.md             P10 设备验收、容量、灰度与上线评审
    ├── High_Concurrency.md        每阶段高并发设计、实测与上线检查
    ├── assets/p2/                 P2 浏览器验收截图
    ├── assets/p3/                 P3 桌面与手机端截图
    ├── assets/p4/                 P4 跨页浏览与手机端截图
    ├── assets/p5/                 P5 桌面渲染、触控、设置及降级截图
    ├── assets/p6/                 P6 桌面与手机游玩记录截图
    ├── assets/p7/                 P7 挑战与横竖屏榜单截图
    ├── assets/p8/                 P8 手机与桌面端战绩截图
    ├── assets/p9/                 P9 手机断网、恢复和后台监控截图
    ├── assets/p10/                P10 报告、脱敏统计和横竖屏截图
    └── TapTap_Play_Reference.md   公开资料和对标核对记录
```

## 3. 依赖方向

箭头表示左侧可以导入右侧代码。网络请求和跨窗口消息是运行时通信，不产生跨端源码依赖。

```text
Client/Player  → Common/WebShared、Common/Contracts
Admin          → Common/WebShared、Common/Contracts
Common/WebShared → Common/Contracts
Client/Samples → Common/GameSdk → Common/Contracts
Server         → Common/Contracts
```

- **玩家端与运营后台**互不导入。两端都使用的浏览器组件放入 `Common/WebShared/`，服务端和游戏 SDK 不依赖该包。某个页面独用的组件、样式和图片跟随页面存放。
- **宿主与游戏**只通过约定的消息通信。宿主校验当前窗口和会话，游戏调用 SDK。演示、判定、渲染等单款游戏逻辑留在游戏包内。
- **公共契约**只包含跨端数据结构、常量和可移植校验逻辑，不依赖 DOM、数据库或特定云运行时。三类契约独立演进，兼容扩展留在原版本，破坏性变化新增版本目录。
- **服务端**由入口装配业务模块和基础设施。运营接口由 `Server/src/entries/` 接收请求，`Server/src/modules/` 负责权限校验及审核、发布和回滚等业务操作。数据库实体、内部审核字段、密钥和存储绑定留在服务端。
- **开发工具**可复用契约。生产运行代码不导入 `Common/Tools/`，该目录不承担面向创作者的 CLI 发布功能。

## 4. 命名与文件归属

| 对象 | 规则 | 示例 |
|---|---|---|
| 顶层、应用与公共包 | 保留现有大小写，新应用和公共包使用 PascalCase | `Client/Player/`、`Common/GameSdk/` |
| 源码子目录和普通文件 | 小写，多个单词用短横线连接 | `save-slots/`、`game-session.ts`、`feed-card.css` |
| 入口与工具约定文件 | 沿用各工具要求的标准文件名 | `index.html`、`main.ts`、`game.json` |
| 单元测试 | 与被测文件相邻，使用 `.test.ts` 后缀 | `runtime/game-session.test.ts` |
| 集成与端到端测试 | 放在所属应用或包的 `tests/` 下，按类型分目录 | `Client/Player/tests/e2e/takeover.spec.ts` |
| 文档 | 沿用现有英文单词加下划线的命名，入口保留 `README.md` | `Game_Bridge_Protocol.md` |

路径引用的大小写与磁盘一致。模块内部按功能归档，不把尚未复用的代码提前移入公共目录。服务端业务目录统一使用稳定的业务名，如 `catalog/`、`feed/`、`publishing/`、`saves/`、`leaderboard/`。入口数量与部署单元数量分别决定，目录拆分不要求拆分微服务。

## 5. 游戏包、配置与产物

- **接入样例**。每个样例有独立目录。纯静态样例可直接包含 `index.html` 和 `game.json`，需要构建的样例在输出目录根部提供这两个文件。样例只通过 SDK 使用宿主能力。
- **真实游戏包**。上传 ZIP、待审解包文件和已发布快照分别存入受控存储，禁止放进玩家端或后台的 `public/`。数据库保存版本指针、摘要及对象键。网页发布与单款游戏发布互相独立。
- **环境配置**。各应用就近维护不含真实凭据的配置模板。浏览器可见的配置只包含公开值。数据库连接串、邮件密钥、对象存储凭据由服务端环境提供。
- **生成文件**。玩家端和后台的构建产物分别写入 `Client/Player/dist/` 和 `Admin/dist/`，各自独立发布。依赖、缓存、覆盖率报告和本地环境文件不纳入源码。数据库迁移和可复现的测试样例随源码维护。

## 6. 按阶段启用

| 阶段 | 首批需要的目录 | 验收场景 |
|---|---|---|
| P0 本地运行 | `Client/Player/`、`Client/Samples/`、`Common/Contracts/src/bridge/`、`Common/Contracts/src/manifest/`、`Common/GameSdk/` | 固定列表切换、演示接管、音频独占、回收和旧消息隔离 |
| P1 网页发布 | `Admin/`、`Common/Contracts/src/api/`、`Server/`、`Common/WebShared/` | 独立构建和部署后台，验证运营权限、上传、校验、隔离预览、发布、回滚和下架 |
| P2 账号与运营 | `Client/Player/src/features/`、`Admin/src/features/`、`Server/src/modules/` 下的 `accounts/`、`saves/`、`social/`、`feed/` | 跨浏览器续玩、并发写冲突、互动去重、推荐降级、运营审核和统计 |
| P3 连续切换与资源分发 | `Client/Player/src/preload/`、`Client/Player/src/cache/`、`Common/WebShared/src/runtime/`、`Server/src/infrastructure/` | 预热复用、待机回收、手机降级、热点文件缓存、回滚和下架后重验 |
| P4 游戏库与搜索 | `Client/Player/src/feed/`、`Common/Contracts/src/api/v1/`、`Server/src/modules/catalog/`、`Server/db/migrations/` | 上架游戏索引、搜索、深链接、分页冲突恢复和手机列表布局 |
| P5 游戏渲染与兼容性 | `Common/GameSdk/src/graphics/`、`Client/Samples/webgl/src/rendering/`、`Client/Player/src/features/` | 共享协议、设备降级、手机画布尺寸、触控和快照并发读取 |
| P6 最近玩过与快速续玩 | `Client/Player/src/features/`、`Common/Contracts/src/api/v1/`、`Server/src/modules/feed/`、`Server/db/migrations/` | 跨设备续玩、列表上限、并发开局与过期移除保护 |
| P7 限时挑战榜 | `Client/Player/src/features/`、`Admin/src/features/`、`Common/Contracts/`、`Common/GameSdk/`、`Common/WebShared/`、`Server/src/modules/leaderboard/`、`Server/db/migrations/` | 横竖屏、从零开局、重复结算、并发读榜、版本隔离与过期清理 |
| P8 战绩与成就 | `Client/Player/src/features/`、`Common/Contracts/src/api/v1/`、`Server/src/modules/leaderboard/`、`Server/db/migrations/` | 账号私有战绩、成就解锁、横竖屏、并发结算与查询隔离 |
| P9 预发布 | `Server/src/entries/`、`Server/src/infrastructure/`、`Server/db/migrations/`、`Server/deploy/`、`Server/tests/`、`Common/Tools/` | 两个实例共享 PostgreSQL，跨进程预览、登录、存档、发布与回滚，手机重连、监控与备份恢复 |
| P10 上线评审 | `Client/Player/src/features/`、`Client/Player/tests/integration/`、`Common/Tools/`、`Server/deploy/`、`Server/tests/` | 双浏览器触控验收、分阶段压测、分流和回退、上线材料复核 |

例如新增“云存档”时，游戏侧读写接口放在 `Common/GameSdk/`，消息结构放在 `Common/Contracts/src/bridge/v1/`，宿主侧授权和转发放在 `Client/Player/src/bridge/`，HTTP 结构放在 `Common/Contracts/src/api/v1/`，修订冲突处理放在 `Server/src/modules/saves/`，表结构与迁移放在 `Server/db/`。

P9 的服务入口为 `Server/src/entries/staging.ts`。私有存储、投递、监控和迁移放在 `Server/src/infrastructure/`。环境模板及网关归 `Server/deploy/`，根目录 `.dockerignore` 限制镜像上下文。`Common/Tools/p9-postgres.ps1` 仅准备开发工具，便携二进制和运行数据不进入源码。玩家网络状态归 `Client/Player/src/features/`，运营状态归 `Admin/src/features/`，跨端状态契约归 `Common/Contracts/src/api/v1/`。双进程与云适配测试见 `Server/tests/p9-staging.mjs`、`Server/tests/p9-adapters.mjs`。

P11 至 P18 共同使用 `Server/db/migrations/0009` 至 `0013` 对应的 SQL 迁移，接口与浏览器验收在 `Server/tests/p12-*.mjs`、`p14-*.mjs`、`p16-*.mjs` 和 `p18-*.mjs`。统一入口为 `Server/tests/p18-suite.mjs`。详细分期说明见[联调记录](P11_P18_Integration.md)。

P19 在 P20 之后落地，按数据库顺序使用 `Server/db/migrations/0015-rooms.sql`。`Server/tests/p19-rooms.mjs` 负责双进程、并发与结算断言，`Client/Player/tests/integration/p19-mobile.mjs` 负责浏览器联机。`Common/Tools/p10.mjs test --p19` 统一运行平台、房间、容量及设备测试。

P20 使用 `Server/db/migrations/0014-wishes.sql`。`Server/tests/p18-suite.mjs --p20` 增跑 `Server/tests/p20-wishes.mjs`，统一评审由 `Common/Tools/p10.mjs test --p20` 调度。

P10 的验收入口与报告生成由 `Common/Tools/p10*.mjs` 负责。Android 映射工具为 `Common/Tools/p10-android.ps1`。帧间隔消息归 `Common/Contracts/src/bridge/v1/`，采集归 `Common/GameSdk/`，宿主转发归 `Common/WebShared/`，设备验收界面归 `Client/Player/src/features/device-check.*`。手机用例在 `Client/Player/tests/integration/p10-mobile.mjs`，负载与分流验证在 `Server/tests/p10-*.mjs`。灰度规则、环境样例与本机验收预算在 `Server/deploy/`。生成报告写入 `test-results/p10/`，只有已核对的脱敏样本进入 `docs/assets/p10/`，实机原始记录和外部证据留在私有目录。

P4 至 P10 的浏览器绘图探测脚本放在 `Common/Tools/graphics-probe.mjs`。它仅供开发验收，游戏运行时不加载 Playwright。P8 的战绩测试放在 `Client/Player/tests/integration/p8-career.spec.ts` 和 `Server/tests/p8-career.spec.ts`，真实结算与多账号对账复用 P7 用例。P7 的挑战流程、榜单服务和协议测试分别放在 `Client/Player/tests/integration/p7-challenge.spec.ts`、`Server/tests/p7-challenge.spec.ts` 和 `Common/Contracts/src/bridge/v1/messages.test.ts`。P6 的历史列表与续玩测试分别放在 `Client/Player/tests/integration/p6-recent.spec.ts` 和 `Server/tests/p6-recent.spec.ts`。P5 的渲染和分发测试分别放在 `Client/Player/tests/integration/p5-renderers.spec.ts` 和 `Server/tests/p5-graphics.spec.ts`。目录相关测试分别放在 `Client/Player/tests/integration/p4-library.spec.ts` 和 `Server/tests/p4-directory.spec.ts`。

## 7. 每阶段的高并发检查

新增或变更高频接口时，在所属阶段文档记录调用频率、请求体与响应上限、状态的共享方式、写入冲突策略、超时和过载行为。跨业务的容量假设、可观测指标、降级顺序与验证结论统一更新到 [高并发设计与容量验收](High_Concurrency.md)。

业务幂等与授权在对应模块实现。唯一约束、索引、分片统计和回填脚本归 `Server/db/migrations/`，按顺序执行。接口竞争测试归 `Server/tests/`，手机切后台、切卡和跨浏览器恢复测试归 `Client/Player/tests/`。区分单机功能验证和多实例容量测试，记录环境、样本和失败条件。测试数据、验证码文件和运行日志留在源码目录之外或忽略目录中。
