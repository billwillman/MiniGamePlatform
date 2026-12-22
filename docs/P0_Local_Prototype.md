# P0 本地运行与验收

[技术路线](README.md) · [目录规范](Directory_Convention.md)

玩家端使用临时展示名 FlipPlay。当前运行原型覆盖固定列表、游戏生命周期和消息协议。只运行仓库内的三个样例，无需云账号或数据库。

## 启动

在项目根目录执行。项目约定 Node.js 20.18 或更高版本、pnpm 10.32.1，依赖由根目录锁文件固定。开发进程使用本机回环地址。

```powershell
pnpm install --frozen-lockfile
pnpm dev
```

本机 Windows 的 PATH 较长。如果 pnpm 子进程提示找不到 node 或 tsc，可以使用项目内的 PowerShell 入口。它只在运行命令时使用精简 PATH，并在结束时恢复。

```powershell
Set-Location -LiteralPath C:\MiniGamePlatform
.\Common\Tools\p0.ps1 install
.\Common\Tools\p0.ps1 dev
```

打开 [本地玩家页](http://127.0.0.1:5173/)。第二个端口 5174 提供样例文件，样例需要宿主握手。启动前可设置 `$env:PLAYER_PORT='5300'`，游戏端口随之变成 5301。若同一地址已在运行，直接打开现有页面即可。前台运行时用 Ctrl+C 停止。

- 在演示画面上下滑动、使用滚轮或方向键 ↑ ↓ 切换。桌面可以点右侧游戏卡片，手机点「开始游戏」旁的四格按钮打开列表。列表打开时暂停当前演示，关闭后恢复。
- 点击画面或「开始游戏」接管，Esc 或「退出游玩」返回演示。扬声器按钮控制声音，默认静音。收藏只保存在当前浏览器。
- 修改玩家端会触发开发服务器更新。修改样例代码后等待重新构建，再切换回对应游戏。更改目录清单或新增样例后重新启动开发服务。

## 样例与边界

| 样例 | 实现 | 接管和操作 |
|---|---|---|
| [落日飞行](../Client/Samples/canvas-2d/src/main.ts) | Canvas 2D 像素场景 | 继续本局，按住或长按空格上升，松开下降 |
| [霓虹疾驰](../Client/Samples/webgl/src/main.ts) | WebGL 着色器和 2D 叠加 | 继续本局，点画面左侧或右侧变道，键盘使用 ← → |
| [节拍脉冲](../Client/Samples/rhythm/src/main.ts) | Canvas 2D 和宿主合成音 | 接管后从零计分，首次接管点击不参与判定。按节拍点击或按空格 |

音游样例只验证开局、输入和声音生命周期，使用帧步进和短音符。精密音频时钟、完整曲目播放和延迟校准不在本阶段。

## 代码入口

| 负责内容 | 路径 |
|---|---|
| 本地构建与双端口服务 | [workspace.mjs](../Common/Tools/workspace.mjs) |
| 固定游戏清单 | [catalog.json](../Client/Player/public/catalog.json) |
| 玩家端入口和切换逻辑 | [main.ts](../Client/Player/src/main.ts) |
| 游戏生命周期、就绪与超时 | [game-session.ts](../Common/WebShared/src/runtime/game-session.ts) |
| 宿主握手和独立消息端口 | [game-channel.ts](../Common/WebShared/src/bridge/game-channel.ts) |
| 消息和清单校验 | [bridge/v1](../Common/Contracts/src/bridge/v1/messages.ts)、[manifest/v1](../Common/Contracts/src/manifest/v1/manifest.ts) |
| 游戏接入及帧循环 | [GameSdk](../Common/GameSdk/src/index.ts) |
| 宿主短音符与静音 | [sound.ts](../Common/WebShared/src/audio/sound.ts) |

每次挂载创建一张沙箱 iframe、一个会话 ID 和一条 MessageChannel。宿主通过 postMessage 向目标窗口交付专用端口，随后双方按协议版本和会话校验消息。宿主管理交互和声音，样例通过 SDK 请求播放短音符。切换时关闭旧端口、移除旧容器并停止声音，过渡动画使用封面。演示与真人模式共用当前实例。

加载超过 8 秒或前台运行期间超过 4 秒没有状态消息，宿主停止该会话，显示重试入口。切后台或打开指南时暂停计时、输入与声音。单个清单无效时跳过该项，整个目录不可用时可重试。

新增本地样例时，在 `Client/Samples/<id>/` 参照已有样例提供 `package.json`、`index.html`、`game.json`、`public/cover.png` 和游戏源码。目录名须与清单 ID 相同。将 ID 加入固定列表并更新工作区依赖。游戏只依赖 `@mini/game-sdk`，不导入玩家端代码。

## 验证

首次运行测试需要安装 Playwright Chromium。通过 PowerShell 入口时，分别选择 `browsers`、`check` 和 `test:stress`。

```powershell
pnpm exec playwright install chromium
pnpm check
pnpm test:stress
```

- `pnpm build` 先检查类型，再将玩家端及各样例构建到各自的 `dist/`。用 `pnpm preview` 查看构建产物。开发与预览默认使用同一组端口。
- `pnpm check` 执行类型检查、构建、契约测试和页面测试。测试服务器使用 5210、5211 两个端口。单独运行 `pnpm test` 或压力测试会复用已有构建产物。
- [常规测试](../Client/Player/tests/e2e/feed.spec.ts) 和 [契约检查](../Common/Contracts/src/bridge/v1/messages.test.ts) 覆盖沙箱、接管、声音暂停、收藏、恢复、跨屏布局、快速滑动及失效消息。
- [切换压力测试](../Client/Player/tests/e2e/switching.spec.ts) 在 Chromium 中依次切换 100 次，每次等待游戏就绪，核对当前 iframe 数量。每 10 次主动回收后采集宿主页 JS 堆及 DOM 指标。数据不覆盖显存、浏览器总内存和手机真机。

## 后续工作

P0 固定目录始终只有一个游戏实例，5174 只提供仓库内的样例。管理后台和服务端使用单独的 [P1 网页发布链路](P1_Web_Publishing.md)，默认从 5180 进入。邻卡预热、按网络预算预取、持久化游戏缓存、离线运行和云存档均未实现。
