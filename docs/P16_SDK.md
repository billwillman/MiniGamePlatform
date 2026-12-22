# P16 · SDK 2.0 游戏服务与手柄

[技术路线](README.md) · [游戏包规范](P1_Web_Publishing.md) · [限时挑战](P7_Leaderboard.md) · [战绩](P8_Career.md) · [高并发评审](High_Concurrency.md)

## 在手机上体验

运行 `pnpm p18` 后打开[落日飞行](http://127.0.0.1:5480/?game=canvas-2d)。登录后点击开始游戏，按住屏幕爬升，松开下降。浏览器识别到标准手柄后，按 A 键或向上推左摇杆也能爬升。经过第三个光环后退出游玩，点“挑战榜”里的“本作榜单与成就”。没有限时挑战的作品可从“操作指南”进入同一面板。

- 穿过至少一个光环即可通过“海岸试飞”，并解锁“初次穿环”。前两个榜分别按本局穿环数从高到低、首次穿环耗时从低到高排名。续玩时从接管时刻重新统计本局表现，原有存档中的得分不参与计算。
- 面板展示本版本的成就、关卡个人通关次数、最佳用时和全服通关次数。游客能看榜单和全服汇总。普通游玩的记录与 P7 限时成绩、P8 生涯成就分别存储。
- 账户数据只在当前上架版本和登录开局下写入。换版后使用新记录，回滚恢复对应版本的记录。后台预览、预热、演示、离线和限时挑战均不启用 SDK 2.0 云服务。

## 接入游戏

保留顶层 `version: 1` 及原有的入口、封面和接管配置。将下面的 `sdk` 字段合并到 `game.json`。可参考[完整示例](../Client/Samples/engines/game.json)和[落日飞行清单](../Client/Samples/canvas-2d/game.json)。

```json
{
  "sdk": {
    "version": 2,
    "boards": [{ "id": "taps", "title": "有效点击", "order": "desc", "maxScore": 3 }],
    "achievements": [{ "id": "clear", "title": "三连击", "board": "taps", "threshold": 3 }],
    "levels": [{ "id": "trial", "title": "轻触练习" }],
    "gamepad": true
  }
}
```

三个数组都要提供，可留空。榜单最多 8 个，成就最多 24 个，关卡最多 32 个。各组内的 ID 唯一，允许 1–64 个小写字母、数字及连字符。标题不超过 32 个字符。榜单支持 `asc` 和 `desc`。分数在 0 到 `maxScore` 之间，均为整数，上限为 2147483647。成就引用同版本已声明的榜单，低分榜达到阈值或更低时解锁，高分榜达到阈值或更高时解锁。所有解锁条件由服务端根据个人最佳计算，游戏不能直接授勋。

在原来的 `@mini/game-sdk` 的 `start` 工厂中使用第四个参数。以下片段从[实际样例](../Client/Samples/canvas-2d/src/main.ts)采用的接口中选取结算相关调用。

```ts
import type { PlatformClient } from '@mini/game-sdk'

async function completeTrial(platform: PlatformClient, points: number, elapsedMs: number) {
  if (!platform.available) return
  const score = await platform.submitScore('taps', points)
  if (score.kind === 'error') return score
  const level = await platform.reportLevel('trial', points >= 3, Math.max(1, Math.round(elapsedMs)))
  if (level.kind === 'error') return level
  const [board, progress] = await Promise.all([platform.leaderboard('taps'), platform.progress()])
  return { score, board, progress }
}
```

| 调用                                     | 结果与约束                                                                                                         |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `submitScore(board, score)`              | 更新个人最佳并返回 `best` 与这个榜已解锁的全部成就 ID。重复提交相同分数不会刷新达成时间                            |
| `reportLevel(level, passed, durationMs)` | 每个普通开局的每个关卡只记一次。用时为 1 到 86400000 的整数毫秒。重复提交同一结果仍成功，更改结果会被拒绝          |
| `leaderboard(board)`                     | 读取前 20 名的公开昵称、分数、是否本人，以及自己的最佳成绩。同分先达成者排前                                       |
| `progress()`                             | 读取本作全部已解锁成就和各关卡的尝试、通过、最快通过耗时及全服次数                                                 |
| 游戏对象的 `gamepad(state)`              | 仅当前游玩中的作品接收按键变化。读取 `state.connected`、至多四个 `axes` 和十七个 `buttons`。拔出或暂停时会释放按键 |

每个请求返回带 `kind` 的结果。`kind === 'error'` 时，`code` 可能是 `login`、`invalid`、`busy`、`expired` 或 `unavailable`。本地操作不应等待网络。需要展示结算反馈的游戏应在退出本局前等待请求完成。网络超时可在同一局内用相同参数有限重试。宿主不向游戏传递账号 ID、登录凭证或数据库开局 ID。完整字段见[共享契约](../Common/Contracts/src/api/v1/platform.ts)。

握手仍使用 v1 的 MessageChannel 和会话标识。新版 SDK 在 ready 消息中声明 `sdk: 2`，宿主在合适的普通开局中启用扩展。旧包不需要更改原有工厂参数、存档或挑战实现。只有清单明确要求手柄的作品会触发宿主轮询。浏览器不支持、设备尚未激活或无标准映射时仍可触屏游玩。

## Godot、Unity WebGL 和 Cocos Creator

[引擎示例目录](../Client/Samples/engines/)提供三次点击通关的适配代码。三份示例共享一套清单和网页引导脚本。美术、场景和引擎导出文件由接入方提供。

1. 运行项目的 `pnpm build:p18` 后，将 `Common/GameSdk/dist/flipplay.js`、`flipplay.css` 和 [bootstrap.js](../Client/Samples/engines/bootstrap.js) 复制到 Web 导出目录。保留原有主画布。在引擎加载脚本之前加入以下外部文件，确保宿主转交端口前已经注册监听器。
2. 将对应的适配代码编入游戏。引擎初始化完毕后，适配器调用一次 `window.FlipGame.attach(listener)`。监听器接收 JSON 字符串事件，包括 `run`、`input`、`gamepad`、`result` 和 `dispose`。用 `setScore` 刷新画面计分，用 `request(id, json)` 提交云请求并按 ID 匹配结果。
3. 在 ZIP 根目录放入导出的 `index.html`、[示例清单](../Client/Samples/engines/game.json)和自备的 `cover.png`，按[网页发布流程](P1_Web_Publishing.md)做隔离预览。预览可检查接管和输入，成绩写入需在正式上架后用登录账号验收。

```html
<link rel="stylesheet" href="./flipplay.css" />
<script src="./flipplay.js"></script>
<script src="./bootstrap.js"></script>
```

- **Godot Web** 将 [FlipPlay.gd](../Client/Samples/engines/godot/FlipPlay.gd) 挂在常驻节点上。连接 `points_changed` 和 `reply` 信号更新界面。脚本持有 [JavaScriptBridge 回调](https://docs.godotengine.org/en/stable/tutorials/platform/web/javascript_bridge.html)引用。
- **Unity WebGL** 将 [FlipPlay.jslib](../Client/Samples/engines/unity/FlipPlay.jslib) 放入 `Assets/Plugins/WebGL`，把 [FlipPlay.cs](../Client/Samples/engines/unity/FlipPlay.cs) 挂在命名唯一的常驻对象上，订阅 `PointsChanged` 与 `Result`。参见 [Unity 网页脚本通信](https://docs.unity3d.com/Manual/webgl-interactingwithbrowserscripting.html)。
- **Cocos Creator Web** 将 [FlipPlay.ts](../Client/Samples/engines/cocos/FlipPlay.ts) 复制到项目脚本目录，在常驻组件的 [onLoad 和 update](https://docs.cocos.com/creator/3.8/manual/en/scripting/life-cycle-callbacks.html) 中使用以下写法。将 Label 和 AudioSource 绑定到该组件。

```ts
import { _decorator, Component, director, Label, AudioSource } from 'cc'
import { attachFlipPlay } from './FlipPlay'
const { ccclass, property } = _decorator

@ccclass('Trial')
export class Trial extends Component {
  @property(Label) label!: Label
  @property(AudioSource) sound!: AudioSource
  private tick?: (dt: number) => void

  onLoad() {
    this.tick = attachFlipPlay({
      points: (n) => {
        this.label.string = String(n)
      },
      pause: (paused) => (paused ? director.pause() : director.resume()),
      mute: (muted) => {
        this.sound.volume = muted ? 0 : 1
      },
      result: (id, result) => console.log(id, result),
    })
  }

  update(dt: number) {
    this.tick?.(dt)
  }
}
```

**导出限制**。使用单线程 Web 模板及包内相对路径，移出内联脚本与样式。P18 游戏域支持 WebAssembly，继续使用独立沙箱。依赖跨域请求、共享内存、第三方脚本或持久化浏览器存储的模板需要适配。当前归档校验允许 `.pck`、`.data`、`.bin` 和 `.wasm`，单文件上限 8 MiB，总量 32 MiB，最多 500 项。部分完整引擎导出会超过限制或超过 8 秒就绪期限。示例未覆盖这些大型导出，也未在三个引擎编辑器中完成实包验证。

## 并发、隔离与验收

- [宿主](../Common/WebShared/src/runtime/game-session.ts)核对窗口、会话、当前模式与开局。每张卡片至多 4 个请求同时在途，最多突发 8 次，随后每秒补充 2 次。手柄输入只在本地转发，静止时不会重复上报。
- [玩家 API](../Server/src/entries/platform.ts)接受 `GET /api/v1/player/platform/:game?snapshot=…&board=…`，省略 board 查询进度。相同路径的 POST 请求由宿主携带 `snapshot`、`run` 和 `request`。单次最多 2 KiB。单进程最多同时读取 24 次、写入 16 次，超限返回 503。数据库按账号限制每 10 秒最多 48 次成功上报，超限返回 429。
- [服务端](../Server/src/modules/platform/platform.ts)在事务内确认当前审核版本及本人 24 小时内未结束的开局。最佳成绩以唯一键和条件更新维护。关卡结果与个人、全服汇总在同一事务提交。全服计数按开局哈希分 32 片。公开前 20 名查询使用有序索引，同进程只合并重叠查询，响应禁止 HTTP 缓存。迁移见 [0012-platform.sql](../Server/db/migrations/0012-platform.sql)。
- 这套服务接受游戏自报的表现。服务端检查规则、版本、账号和开局，无法证明客户端实际操作。请勿据此发放有价值的奖励。生产前仍需按热点榜单的读取量和同秒通关峰值做压测，验证数据库锁等待、P95/P99 与分片汇总对账。

## 本机验收记录

`pnpm test:p18` 中的以下两个场景已在本机通过。旧握手、规则校验、越界消息和身份字段剥离另有[桥接单测](../Common/Contracts/src/bridge/v1/messages.test.ts)。

| 场景                                                 | 观察结果                                                                                                                                                                                              |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [双实例 API](../Server/tests/p16-sdk.mjs)            | 同一关卡 8 次并发重交只增加 1 次尝试和 1 次通关。冲突结果、无效局号、已结束开局、错误版本均拒绝写入。高低分榜各自保留最佳，个人成就与关卡状态对游客隐藏                                               |
| [Chromium 手机模拟](../Server/tests/p16-browser.mjs) | 在 390×844 触屏视口游玩《落日飞行》，真实登录开局和关卡上报成功。在 568×320 横屏检查榜单面板无横向溢出。模拟标准手柄只在游玩中轮询。生成的 `flipplay.js` 与引导脚本完成握手、输入、成绩回执及暂停拒写 |

浏览器验收使用模拟手柄和 JavaScript 回调。真实手机、实体手柄和三套引擎的导出包仍待验证。
