# P21 作品接入、P24 SDK 与 P26 关卡尝试

本轮只跑本机双进程、独立 PostgreSQL 与 Chromium 触屏模拟。真机内存、设备授权、跨网首屏速度及线上容量留到 P28 核验。所有导出都在 `test-results/p27` 的独立目录完成，示例不占用正式目录的作品 ID。

## 从导出到上传

仓库根目录使用以下命令。已有 HTML5 ZIP 不需要额外安装引擎。Godot 步骤可选，下载使用 Godot 官方仓库的 4.6.1 标准版、模板和许可文件，使用 Python 3 与 curl。Windows 标准版编辑器通过官方 SHA-512 清单校验。也可将环境变量 `GODOT4` 指向同版本标准版可执行文件，再省去 `--win64`。

```powershell
node Common/Tools/p21-sample.mjs
python Common/Tools/p21-template.py --win64
node Common/Tools/p21-sample.mjs --godot
node Common/Tools/p24-cocos.mjs
```

- [云端信号](../Client/Samples/skyline) 用 Canvas 2D 绘制。白色信标进入光圈时点击，连续三次命中记一次通关。支持触屏、鼠标、英文提示和离线授权。演示不计关卡成绩，服务不可用时仍允许游玩。
- [月球接力](../Client/Samples/moonhop) 用 GDScript 实现，使用 Godot 4.6.1 标准版真实导出的 WebGL 2 单线程 Web 运行库和 PCK。月球贴近目标星时点按。宿主通过引擎适配器发送输入、暂停和恢复事件。官方 Mono 版在本机拒绝 Web 导出，因此使用同版本标准版。
- [共振环](../Client/Samples/pulse) 使用 Cocos Creator 3.8.8 真实导出 web-mobile 项目，两个光环重叠时点击。独立构建命令从 `COCOS_CREATOR` 或本机默认安装目录读取可执行文件，复制自有场景及脚本到临时构建目录后再导出。用该版本自带的 ccbuild 关闭 JIT，目标为现代浏览器，去掉旧环境的动态执行补丁，将内联引导改为同包脚本、内置启动图改为同包 PNG 并按匿名 CORS 加载。平台保持原有脚本和图像来源限制。只改启动封装时可追加 `--package-only --reuse-engine`，改玩法、场景或引擎版本后需完整导出。对外分发前还需复核各引擎版本及附带依赖的许可。
- 在创作者网页上传 `test-results/p27/samples/skyline.zip`、`moonhop.zip` 或 `pulse.zip`，查看对应版本检查结果并发布社区版。推荐需再送审。样例包根目录都有 `index.html`、`game.json`、`cover.png` 和本地脚本。Godot 的许可放在包内 `licenses.json`。
- 保持单文件 8 MiB、解压总量 32 MiB、500 项限制。Godot 原始 WASM 为 37,685,705 B，gzip 后为 9,496,782 B，分别存入两份小于等于 5 MiB 的文件，通过浏览器原生解压流送给引擎。首屏高于 4 MiB 建议值，试跑报告会提示。该方案仍需要编译完整 WASM，未验证低内存手机。缺少 WebGL 2 或浏览器解压流时，平台按启动失败处理，可返回其他作品。

## game.json 可选字段

旧 v1 清单兼容。示例见 [完整清单](../Client/Samples/skyline/game.json) 和 [校验器](../Common/Contracts/src/manifest/v1/manifest.ts)。语言随宿主设置切换，找不到对应文案时沿用原始标题、提示和游戏自带文案。以普通文本渲染这些字段。

| 字段          | 取值与用途                                                                                                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `orientation` | `any`、`portrait`、`landscape`。SDK 比较实际视口并提供旋转提示，不锁屏                                                 |
| `platforms`   | `mobile`、`desktop` 的非空去重数组。按主指针估计，混合输入设备可继续尝试                                               |
| `inputs`      | `tap`、`drag`、`mouse`、`keyboard`、`gamepad`、`motion`、`haptic` 的非空去重数组。输入声明不会自动授予系统权限         |
| `locales`     | 按 `en`、`zh-CN` 设置 `title` 和 `hint`，各至多 80 字符。可加 `ui`，最多 64 条，每条最多 128 字符。清单总长仍限 16 KiB |
| `offline`     | 明确设置 `allow` 才授权离线，缺省或 `online` 保持在线                                                                  |
| `multiplayer` | P25 的 `{ "template": "rally-v1", "seats": 2 }`，可选 4 人，禁止同时声明离线授权                                       |

## SDK 接口与回退

`start((canvas, tone, reportRenderer, cloud, device) => game)` 保留已有前四个参数。游戏在 `display(info)` 收到视口与本地化数据，也能用 `device.display` 主动读取宽高、像素比、语言、`text?.ui`、`rotated`、设备匹配和减少动态效果偏好。客户端按实际尺寸重排，触控位置继续按 0–1 归一化。引擎侧可接收 `display` 消息并调用 `pause(boolean)`。键盘与鼠标声明用于描述支持的设备，宿主没有向第三方游戏传输全局按键。

`device.capabilities` 提供基础输入、手柄、暂停、倾斜和短震候选能力。手柄继续走宿主的标准按键转发。普通单人游玩可调用 `device.setPaused(true/false)` 暂停 SDK 绘制，保留恢复输入与心跳。引擎独立循环仍须响应宿主 `run.mode`。挑战、联机和演示禁用游戏内局部暂停。宿主切后台优先暂停，清理输入与设备监听。授予过的传感器在恢复后也要重新启用。

只有在用户主动开启后才应调用 `await device.tilt((x,y)=>...)`。浏览器拒绝、沙箱限制或 1 秒未收到样本时返回 false，游戏须继续支持触控。采样最多每秒 20 条，归一化到 ±1，调用 `device.stopTilt()` 可退出。短震 `device.vibrate()` 每次 16 毫秒、间隔至少 250 毫秒，不可用时返回 false。平台没有为上传游戏放宽沙箱权限。

`await cloud.rivals(board)` 返回 `{kind:'rivals',targets:number[]}`，按当前快照和榜单方向，从最近关注的 256 人中筛选互关玩家，排除拉黑和已被限制的目标，仅给出最多 5 个比本人更优的不同成绩，按最近可超越的目标排序。无个人纪录时从最容易追赶的目标开始。未登录返回登录错误。目标接口不返回昵称和账号。榜单与进度仍复用原接口。

## P26 重试与并发

```js
await cloud.reportLevel('dawn', false, 1800, 1)
await cloud.reportLevel('dawn', false, 1500, 2)
await cloud.reportLevel('dawn', true, 1300, 3)
await cloud.reportLevel('dawn', true, 1300, 3) // 同一尝试的重传
const result = await cloud.progress()
```

- 尝试号范围 1–1,000,000，每局每关独立分配。旧调用缺省为 1。同一尝试重传必须沿用原耗时和结果，否则 HTTP 409。登录、在玩、已批准版本、关卡定义、快照和身份均由服务端校验。
- [0016 迁移](../Server/db/migrations/0016-sdk.sql) 将唯一键扩展为 `(run,level,attempt)`，历史数据归到首次尝试，历史上报时间留空。迁移会重建主键索引，上线前应在副本评估锁等待。新记录和个人进度、32 个统计分片在一个事务内写入。仅首次写入增加计数，失败重传仍占请求配额。
- 宿主最多并行 4 次调用，允许 8 次突发，之后每秒 2 次。服务端每进程 SDK 写入口限 16 个在途请求，登录用户 10 秒至多 48 次写。遇到 busy 时退避后重传原尝试号。统计从上报结果推导，未上报的中途退出无法作为一次失败单独计数。
- 成就保留原榜单阈值，可加 `kind: 'attempts'` 或 `kind: 'clears'` 并指定 `level` 与正整数 `threshold`，由 `progress()` 按当前快照的个人累计值计算。

## 本机复测

`node Common/Tools/p24-controls.mjs` 在 Chromium 中检查旧清单、英文翻译、缺翻译回退、模拟拒绝倾斜授权、旋转提示、减少动画偏好、局部暂停和联机禁用局部暂停。模拟的拒绝结果不表示真实手机权限行为已验证。

| 作品和引擎                    | 390 × 844 单次首屏传输 | 从启动到可交互 | 暂停与恢复                                                    |
| ----------------------------- | ---------------------: | -------------: | ------------------------------------------------------------- |
| 云端信号 · HTML5              |               13,162 B |         257 ms | 通过                                                          |
| 月球接力 · Godot 4.6.1 标准版 |            9,829,636 B |         845 ms | 通过，首屏大小告警                                            |
| 共振环 · Cocos Creator 3.8.8  |            3,879,361 B |       2,184 ms | 通过                                                          |
| Unity WebGL                   |                   未测 |           未测 | 找到 Unity Hub，未检出可用的 Unity 编辑器，保留现有引擎适配器 |

表中是本地不同轮次的单次采样，启动时间会随机器负载变化。三款均查看过触控试跑截图，均通过本地作者上传、社区发布和推荐审核测试。

[P27 最终构建的复测数据](P27_Integration.md#真实包单次试跑)单列。构建过程会从已准备的包中复制 Cocos 和 Godot 产物，变更引擎或游戏源码后先重新导出，再构建平台。测试使用 `Server/dist-p27/samples/` 中的 ZIP，通过浏览器操作创作者上传表单。

完成 `pnpm run build:p27` 后运行 `node Common/Tools/p24-check.mjs`。脚本默认在 5770–5773 和 PostgreSQL 15770 使用隔离实例（可用 `P24_PORT` 改基础端口，数据库端口随之加 10000），上传 ZIP，校验无效方向、重复输入、错误翻译与离线联机冲突，等待试跑并通过本机社区发布、送审和批准链路。结果写入 `test-results/p27/p24.json` 及同目录的 `*-trial.jpg`。若本地没有 Godot 或 Cocos ZIP，测试只记录实际上传的样例。两个服务实例上的 12 次重复并发请求验证了 3 次尝试、1 次通关、2 项成就，作者看板显示 1 局、2 次重试、1 局已通关，另覆盖旧请求、冲突、互关与拉黑。这是正确性回归，不能据此推断线上吞吐。
