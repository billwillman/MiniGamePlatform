# P11–P18 · 本地运行与联调验收

[技术路线](README.md) · [开发计划](P11_P20_Roadmap.md) · [目录规范](Directory_Convention.md) · [容量边界](High_Concurrency.md)

八个阶段共用一套本机环境。玩家站、创作者站、运营站、游戏文件站分别提供服务，两个应用进程共享 PostgreSQL 和本机文件。现有 P0–P10 启动入口保留。[P20 许愿与发布验收](P20_Wishes_Release.md)使用独立环境，[P19 双人联机版](P19_Multiplayer.md)包含 P20 功能。AI 创作和 CLI 发布不在本轮范围。

## 直接体验

| 站点 | 建议操作 |
|---|---|
| [玩家端](http://127.0.0.1:5480/) | 点「发现」切换推荐游戏、社区作品、我的关注。游客可打开离线游戏，登录后可以修改偏好、评论和关注 |
| [创作者中心](http://127.0.0.1:5483/) | 先在玩家站申请，批准后用同一邮箱独立登录并上传 ZIP，预览并发布社区版，提交推荐审核 |
| [运营工作台](http://127.0.0.1:5481/) | 解锁后进入「创作者」审批。回到「版本管理」审核对应作品，另有社交举报和作品分析 |
| 游戏域 `127.0.0.1:5482` | 仅提供受控游戏资源、临时预览和社区版本。直接访问根路径没有站点首页 |

开发信箱位于 `%LOCALAPPDATA%\MiniGamePlatform\P18\mail\`，按登录页显示的文件名取验证码。本机运营凭据位于同级 `operator.key`。两者都不应加入代码、截图或公共目录。

首次体验可在上传窗口依次选择 `Server/dist-p18/samples/studio-flight-v1.zip` 和 `studio-flight-v2.zip`。先把第一版发布到社区并申请推荐，在运营站批准后再发布第二个社区版本。用 [社区分享](http://127.0.0.1:5480/p/studio-flight) 和 [推荐分享](http://127.0.0.1:5480/g/studio-flight) 检查两条链接。初次启动只提供三款平台游戏，示例上传前分享页会提示未发布。

## 启动和复验

从工程根目录运行。Windows 长 PATH 环境可用现有 PowerShell 脚本。安装依赖和浏览器仅在首次使用或依赖变化时执行。

```powershell
.\Common\Tools\p0.ps1 install
.\Common\Tools\p0.ps1 browsers
.\Common\Tools\p0.ps1 p18
```

`pnpm run p18` 执行类型检查、构建、迁移并启动服务。已有构建可用 `pnpm run start:p18`。默认只监听本机回环地址。按 Ctrl+C 正常关闭。可用 `P18_PORT` 调整四个连续端口，`P18_PG_PORT` 调整数据库端口，`P18_DATA` 指定单独数据目录。默认应用端口 5480–5483，两个内部进程用 5580–5587，数据库用 15518。PostgreSQL 17 二进制沿用 [P9 环境](P9_Staging.md)。

```powershell
.\Common\Tools\p0.ps1 build:p18
.\Common\Tools\p0.ps1 test:p18
```

[集成测试](../Server/tests/p18-suite.mjs)在临时目录独立建库，使用 5490–5493、5590–5597 和 15519。不要把临时测试环境当作演示站。脚本会更新 `docs/assets/p18/` 下的联调截图。测试中看到的第四款作品、创作者账号和模拟数据不会进入演示站。

## 验收结果

| 阶段 | 本机已验证 | 尚待补齐 |
|---|---|---|
| [P11 身份](P11_Accounts.md) | 会话、编辑资料、审批竞争、冻结恢复和跨作者隔离 | 运营人员实名分权与长期审计 |
| [P12 创作者中心](P12_Creator.md) | 错误包恢复、版本去重、资料、预览、作者归属 | 大包分片、配额、转码、孤立文件回收 |
| [P13 双版本](P13_Channels.md) | 同一作品社区 v2 和推荐 v1 各自正确打开。审核拒绝、撤回、下架与回滚 | 生产 CDN 撤回联调 |
| [P14 发现](P14_Discovery.md) | 分类、个人主页、发现页和移动布局 | 真机触控、软键盘和安全区 |
| [P15 社交](P15_Social.md) | 关注、一级回复、通知、屏蔽、举报、限制和恢复 | 热点作者长压与长期保留策略 |
| [P16 SDK](P16_SDK.md) | 自定义榜、成就、关卡、并发去重、标准手柄模拟和打包后的引擎桥握手 | 三种引擎实际导出包、实体手柄和服务端裁判 |
| [P17 离线](P17_Offline.md) | 三款内置游戏保存、断网重开、接管、移除和清空 | Android、iOS 安装与缓存回收实测 |
| [P18 推荐](P18_Recommendations.md) | 兴趣排序、屏蔽、游标隔离、负反馈、双实例负载与运营分析 | 线上效果实验、真实流量和长稳验证 |

本机 `build:p18` 与 `test:p18` 通过。原型和桥协议 14 项、P8 累计回归 47 项通过。P9 双实例发布、跨实例登录、过载恢复、数据库备份还原和模拟适配器测试通过。本轮未重做 P10 真机、云端或灰度评审，保留[上线暂缓结论](P10_Release.md)。

## 查看画面

[桌面发现页](assets/p18/desktop.png) · [320 宽窄屏](assets/p18/compact.png) · [390 宽竖屏](assets/p18/discover.png) · [844 宽横屏](assets/p18/landscape.png) · [游戏页](assets/p18/player.png) · [社区试玩](assets/p18/shared.png) · [创作者中心](assets/p18/creator.png) · [运营审批](assets/p18/creators.png) · [离线管理](assets/p18/offline.png) · [推荐设置](assets/p18/preferences.png) · [作品分析](assets/p18/quality.png)
