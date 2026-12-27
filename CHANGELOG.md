# 版本记录

## 3.0.0 · 2026-12-27

[个人助理分支](https://github.com/18haventgirl/Aide/tree/feature/aide-personal-agent) · [离线体验](demo/Aide-demo.zip) · [产品目标](docs/personal-agent.md) · [验证记录](docs/quality.md)

从 `feature/aide-evidence-studio` 的 `fceca13` 继续，保留健康档案。首次访问可试用独立的个人助理示例，登录后进入「今天」。

- **长期记忆**。支持四类信息、置顶、停用、遗忘、版本校验和跨会话选用。可在本机提取专注时段，再由用户决定是否填入。
- **行动计划**。目标经 AI、模板或手动拆分后进入时间预览。批准后写入真实待办。允许重排剩余步骤、撤回未变动的批次、保存笔记并完成任务。
- **主动跟进**。根据进度和时间给出一条下一步建议，允许静音当天。支持日历文件导出和可选提醒，不会直接写外部日历。
- **界面**。统一登录、首页、对话、计划、记忆和个人记录的桌面与窄屏布局。支持一周日程、时间线、快捷搜索、可收起侧栏、回复转计划和保存记忆。
- **个人记录**。直接查阅交付笔记，按标题和正文搜索，编辑标签。待办支持筛选、翻页、统计、清空截止时间和跨时区编辑。逾期条件在数据库分页前生效。
- **工具助手**。增加对话快捷入口、中文指令、可恢复原文的 AI 整理草稿与跨笔记和待办的搜索。分开查询实际完成时间和截止时间。可通过系统回执重新打开记录，快捷保存和查询无需模型。
- **工具协议**。可显式开启逐次校验 JSON 的网关兼容模式。加入假成功、提交后模型中断、跨账号回查和并发重试测试。增加 `--live --records` 低请求量自检。
- **网关凭据**。Windows 支持显式选择按当前用户加密保存密钥，按 HTTPS 地址区分。提供本机验证和主动轮换。
- **自托管**。增加按需构建的 AI 网关镜像。运行时读取挂载文件，生产环境要求 HTTPS，默认核心镜像保持独立。增加隔离网关下的实际容器测试。
- **测试与交付**。新增个人助理全流程、真实模型限额抽测、并发与数据恢复检查。更新可断网的 HTML、便携包和 Docker 构建。

升级前先备份。用同一份新版本服务端和前端，启动后创建新表。旧对话、笔记和病历不会自动转为记忆。此版本采用单进程 SQLite，默认数据库和备份未加密。切换版本时先停止旧实例，保留备份与原始数据目录。

## 2.0.0 · 2026-12-27

开发分支 [`feature/aide-evidence-studio`](https://github.com/18haventgirl/Aide/tree/feature/aide-evidence-studio) · [下载演示](demo/Aide-demo.zip) · [升级和恢复手册](docs/deployment.md) · [可复现结果](docs/quality.md)

### 基线与归属

本轮从 `codex/medical-layout-fixtures` 的 [`5225b87`](https://github.com/18haventgirl/Aide/commit/5225b8737cd3747b5768524bcb73cb2bc01b11d4) 出发，在 [`5494281`](https://github.com/18haventgirl/Aide/commit/549428145b1611e3680ca2bc81a418fc6d007dad) 保留合并历史并整合 `codex/medical-rag-data-upgrade` 的 [`35dac5b`](https://github.com/18haventgirl/Aide/commit/35dac5ba178a64969429ef35ac12a893e3e141ec)。原有项目提供病历版面解析、健康记录历史、Agent 对话和资料检索研究。默认分支与其他开发线保持独立。

### 产品与工程改动

| 变更 | 代表提交 | 验证方式 |
| --- | --- | --- |
| 本地账号与服务端身份校验，WebSocket 会话和标签页切换保护 | [`cc2e1e3`](https://github.com/18haventgirl/Aide/commit/cc2e1e3506ae8e08b7c65bf0554bb5b7be3780ff)、[`3952126`](https://github.com/18haventgirl/Aide/commit/3952126ac09d3423ada79b0aa9c3def81dee4e85) | 旧会话、归属、权限、切换账号和退出 |
| 本地字段提取、原文引用、健康概览、就诊对比与复诊清单 | [`ae5c25d`](https://github.com/18haventgirl/Aide/commit/ae5c25dd5f4149145a6e7a7ce31a0734dc142675)、[`4994411`](https://github.com/18haventgirl/Aide/commit/499441186816b1f1e67cf95b218b396039e41a2a) | [浏览器回归](ui/e2e/studio.mjs) |
| 个人空间在导出前重新核对字段和来源，支持重试与取消 | [`cbe3ca4`](https://github.com/18haventgirl/Aide/commit/cbe3ca49e28f9592722c1ffa93ec7941a84295c7) | [跨设备更正与打印回归](ui/e2e/studio.mjs) |
| Web Worker、中文检索、时间范围、数值条件及回归题 | [`34f11c7`](https://github.com/18haventgirl/Aide/commit/34f11c7a7b503f378d4ab9703a70eb1759e06f31)、[`cd0eab3`](https://github.com/18haventgirl/Aide/commit/cd0eab341f57ec08f8803382f91ffb51877e2a33) | [评测入口](ui/eval/evaluate.mjs) |
| Agent 的流式持久化、取消、MCP、外部解析目标确认 | [`077691f`](https://github.com/18haventgirl/Aide/commit/077691f81dd0e9ddeebfd3ea3ef347dbce219e64)、[`b01c94f`](https://github.com/18haventgirl/Aide/commit/b01c94f982e523b61a464026a54872108cdcd29c)、[`f8cf056`](https://github.com/18haventgirl/Aide/commit/f8cf056af5c23d6ed848ce5805af6ec9e55c2b95) | [本机模型联调](scripts/smoke_agents.py) |
| 前端依赖与 PDF 资源更新、Unicode 路径、单文件演示 | [`12252e0`](https://github.com/18haventgirl/Aide/commit/12252e08cd85dd0fd4fc09b591f050ebf64a7a62)、[`3d842eb`](https://github.com/18haventgirl/Aide/commit/3d842eb650cf86576ea50d35bb38d39b3fd5f947)、[`631e932`](https://github.com/18haventgirl/Aide/commit/631e93217b78f0027084bebcbd94d6adde8ae9c2)、[`bf93e5e`](https://github.com/18haventgirl/Aide/commit/bf93e5e5985a53bdb00585f9e609d10986204c27) | [脱网回归](ui/e2e/standalone.mjs) |
| 本地启动器、运行包、镜像及独立恢复演练 | [`af10f42`](https://github.com/18haventgirl/Aide/commit/af10f4220849afaaf1368056f59e147e0650a9ec)、[`5528d83`](https://github.com/18haventgirl/Aide/commit/5528d83e044bc0fe90dfc7852eba92cc47897227)、[`8418242`](https://github.com/18haventgirl/Aide/commit/84182420d50da764eef37e84d238ecb9e4715e2e)、[`8baf913`](https://github.com/18haventgirl/Aide/commit/8baf913aa9a27354887bc28f7d8c8d191c5e957f)、[`bd2617d`](https://github.com/18haventgirl/Aide/commit/bd2617de9e6641b40c3cad2f0258c548b5a57a1b) | [构建与检查](.github/workflows/verify.yml) |

### 升级前需要确认的变化

- 移除共享演示登录。示例空间使用虚构记录，不写入个人数据库。真实账号由可信终端创建，旧共享用户编号不会自动映射给新账号。
- 浏览器改用同源 HttpOnly Cookie，不再通过 URL 传递认证令牌。旧版客户端需更新。生产环境必须设置精确的 HTTPS 来源并关闭 SQL 调试日志。
- 默认启动路径不再依赖模型、显卡或独立 MCP 服务。外部解析需确认模型目标。资料库、OCR、模型适配器分别按需安装。
- 本地启动器默认使用仓库根目录 `data/aide.sqlite`，容器使用独立卷。先核对原有路径和数据归属，保留旧版程序与快照，在新目录演练恢复。不能保证任意历史版本的数据库与 2.0 直接互通。
- 发布包不包含业务数据库、模型权重、原始语料或密钥。备份、历史和用户导出的文件需要单独保护。

这里的版本号标识仓库中的应用和构建产物。线上环境、托管域名和外部模型需要部署方另行配置。
