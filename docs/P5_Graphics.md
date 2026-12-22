# P5 游戏渲染与兼容性

[技术路线](README.md) · [目录规范](Directory_Convention.md) · [P4 游戏库](P4_Library_Search.md) · [高并发设计与容量验收](High_Concurrency.md)

《霓虹疾驰》已接入四种赛道渲染方式。桌面和手机共用同一个游戏包，设备在本地选用可用的实现。角色、碰撞判定、触控、计分和存档沿用同一套游戏逻辑。《落日飞行》和《节拍脉冲》继续使用 Canvas 2D。

[P6 最近玩过与快速续玩](P6_Recent_Play.md) 复用这套渲染和回退机制，使用独立服务与数据目录。

## 本机启动

在 Windows 工作区根目录使用 Node.js 20.18 或更高版本。已安装当前依赖时可跳过 install。

```powershell
Set-Location -LiteralPath C:\MiniGamePlatform
.\Common\Tools\p0.ps1 install
.\Common\Tools\p0.ps1 p5
```

也可用 `pnpm p5` 构建并启动。`pnpm build:p5` 执行类型检查和构建，`pnpm start:p5` 复用已有产物。停止本机服务按 Ctrl+C。

| 入口 | 用途 |
|---|---|
| [玩家端](http://127.0.0.1:5250/) | [直接进入霓虹疾驰](http://127.0.0.1:5250/?game=webgl)，点击左上方渲染名称选择后端 |
| [运营后台](http://127.0.0.1:5251/) | 使用 `%LOCALAPPDATA%\MiniGamePlatform\P5\operator.key` 解锁，隔离预览默认自动选择 |
| `127.0.0.1:5252` | 仅分发快照和预览文件 |

`P5_PORT` 调整三个连续端口的起点。`P5_DATA` 指定本地私有目录，默认在 `%LOCALAPPDATA%\MiniGamePlatform\P5`，开发验证码写入其中的 `mail`。本阶段独立初始化，未迁移 P1 至 P4 数据。只监听本机回环地址。首次启动后样例已作为不可变版本保存。更新游戏源码后重新构建，从运营后台上传 `Server/dist/samples/webgl.zip` 并预览、审核、发布，已有快照不会被构建覆盖。

## 玩家操作与回退

1. 演示画面左上角显示游戏报告的实际后端。点开设置暂停演示，查看当前选择与回退原因。偏好按浏览器和游戏 ID 保存。存储不可用时暂存到本页内存。
2. 自动选择会依次尝试 WebGPU、WebGL 2.0、WebGL 1.0、Canvas 2D。手动选择从指定方式开始向下尝试。实际切换成功后才替换赛道画布。关闭弹窗恢复演示，点击“开始游戏”或赛道接管，游玩期间隐藏设置入口。
3. 无安全上下文、适配器不可用、创建设备失败、着色器或管线失败时尝试下一种实现。每个候选的异步初始化等待上限为 2 秒，等待时仍可操作。计时器无法中断阻塞主线程的同步驱动调用。超时、改选或卸载后，迟到的设备结果会释放。
4. 设备或上下文丢失时先由 Canvas 2D 接管画面，再尝试下一档。保持当前 iframe、局号与存档数据，不会自动反复申请刚丢失的设备。下次重新进入游戏会按偏好重新选择。Canvas 2D 也无法工作时走平台的加载错误与重试流程。

![桌面 WebGPU 赛道](assets/p5/desktop-webgpu.png)

## 接入另一款游戏

在 [game.json](../Client/Samples/webgl/game.json) 里按实际实现声明可选字段。下面是本样例使用的字段片段。

```json
{ "renderers": ["webgpu", "webgl2", "webgl", "canvas2d"] }
```

- [发布校验](../Server/src/modules/publishing/archive.ts) 保留合法声明，拒绝空数组、重复值和未知值，兼容未声明的旧包。允许 `.wgsl`、`.glsl`、`.vert`、`.frag` 文本资源。示例用 Vite 将着色器内联在游戏 JS 中，单一快照适配各后端。
- [游戏入口](../Client/Samples/webgl/src/main.ts) 通过 SDK 的 `start` 取得画布、音效和报告回调。用 [createSurface](../Common/GameSdk/src/graphics/surface.ts) 注册本游戏的渲染工厂及 Canvas 2D 保底实现。将 `selectRenderer` 交给 `surface.select`，逐帧调用 `surface.draw`，退出时调用 `surface.dispose`。接入方须提供每种已声明后端的绘制逻辑。旧包继续使用原来的代码。
- [WebGPU](../Client/Samples/webgl/src/rendering/webgpu.ts) 使用 [WGSL](../Client/Samples/webgl/src/rendering/road.wgsl)、全屏三角形和复用的 16 字节参数缓冲。[WebGL](../Client/Samples/webgl/src/rendering/webgl.ts) 分别编译 GLSL ES 3.00 和 1.00。降级至 [Canvas 2D](../Client/Samples/webgl/src/rendering/canvas.ts) 后缓存天际线，简化道路光效。车辆和晶体共用一层透明画布。
- [v1 桥协议](../Common/Contracts/src/bridge/v1/messages.ts) 的 `run.renderer` 表示偏好，`run.visibleBottom` 为演示可见底边占比。`renderer` 返回实际后端及 `initial`、`fallback`、`timeout` 或 `lost` 原因。`viewport` 仅在握手和尺寸变化时报告宽高。[宿主](../Common/WebShared/src/runtime/game-session.ts) 检查会话、字段与游戏声明。玩家设置在 [graphics.ts](../Client/Player/src/features/graphics.ts)。发布目录的 `graphics: 1` 标识 P5 服务，单款游戏菜单由清单控制。

## 手机端验收

- 在 320×568、375×812、390×844、430×932、932×430、844×390 和 568×320 的浏览器模拟视口下切换后端，检查 3 倍像素密度、弹窗、触控、横竖屏尺寸与原局恢复。按信息栏实际位置调整演示车辆和晶体终点，接管后使用完整赛道。
- 部分模拟环境中，跨域 iframe 的内部视口只有外部容器的三分之一。仅当两个方向都测到与宿主设备像素比吻合的偏差时，宿主才调整 iframe 尺寸。测试同时核对内部视口与可见舞台的 CSS 宽高，容差 1 像素。
- 渲染倍率上限为 2，长边不超过 2048 像素。粗指针设备每张主画布最多 80 万像素，其他设备最多 144 万。数值用于控制离屏开销，实际显存还受交换链、覆盖层和驱动影响。
- 下列截图来自本机 Chrome 触控模拟。Android、iOS 和内嵌 WebView 的真机帧时间、耗电、显存、切后台和热降频仍需分别验证。

| 小屏 WebGPU | 渲染设置 | 竖屏 WebGL 2.0 |
|---|---|---|
| ![320 宽演示](assets/p5/compact.png) | ![设置弹窗](assets/p5/settings.png) | ![竖屏赛道](assets/p5/portrait-webgl2.png) |

![横屏 Canvas 2D 演示](assets/p5/landscape-canvas.png)
![横屏接管](assets/p5/landscape-play.png)

## 复测

2026-12-21 本机构建和类型检查通过。P5 集成套件 32 项全部通过，覆盖发布、账号、存档、预载、游戏库和渲染。另跑固定列表的 9 项回归及 1 项压力测试，连续换游 100 次后仅保留一个游戏实例。固定列表压力测试不包含 P5 的额外待机帧。

首次运行测试可用 `.\Common\Tools\p0.ps1 browsers` 安装 Chromium。先运行 `pnpm build:p5`，再运行 `pnpm test:p5`。P1 至 P5 测试共用 5230–5232，分开执行。启动 P5 本地服务后运行 `pnpm probe:p5`，保留两个样例“落日飞行”和“霓虹疾驰”在架。

[探测脚本](../Common/Tools/graphics-probe.mjs) 先在独立沙箱画布检查像素读回，再进入真实赛道并在游玩中主动销毁设备、触发上下文丢失。2026-12-21 本机 Windows 无头浏览器结果如下。

| 浏览器 | 实际游戏切换路径 | 开局请求 |
|---|---|---|
| Chrome 159.0.8154.108 | WebGPU → WebGL 2.0 → WebGL 1.0 → Canvas 2D | 1 |
| Edge 159.0.4402.72 | WebGPU → WebGL 2.0 → WebGL 1.0 → Canvas 2D | 1 |
| Playwright Chromium 145.0.7632.6 | 无 WebGPU 适配器，WebGL 2.0 → WebGL 1.0 → Canvas 2D | 1 |

[玩家端专项](../Client/Player/tests/integration/p5-renderers.spec.ts) 验证预载、超时、迟到设备、编译失败、游玩进度和触控。[服务端专项](../Server/tests/p5-graphics.spec.ts) 验证新旧清单、消息边界与并发读取。并发数据和上线前要求见 [高并发设计与容量验收](High_Concurrency.md)。
