# Aide · 有长期记忆的个人 AI 助理

[![Verify Aide](https://github.com/18haventgirl/Aide/actions/workflows/verify.yml/badge.svg?branch=feature%2Faide-personal-agent)](https://github.com/18haventgirl/Aide/actions/workflows/verify.yml?query=branch%3Afeature%2Faide-personal-agent)

> 周五要做一次项目分享。我每晚只有 45 分钟，喜欢先写提纲。今天先做什么？

Aide 记下你愿意保留的偏好，把目标排进真实可用的时段。先核对时间表，再一次创建待办。第二天回来时，它会根据完成情况接着建议。错过时间可以只重排剩下的部分。

**[下载免安装演示](https://github.com/18haventgirl/Aide/raw/refs/heads/feature/aide-personal-agent/demo/Aide-demo.zip)** · [一页项目介绍](docs/assets/assistant/portfolio.pdf) · [接入对话模型](docs/deployment.md#单独运行智能对话) · [产品计划](docs/personal-agent.md) · [设计说明](docs/assistant-design.md) · [测试与复现](docs/quality.md)

![Aide 今天。上午或下午的问候、建议先做的步骤、可翻周的日程和记忆入口。](docs/assets/assistant/today.png)

## 一分钟体验

解压后直接用浏览器打开 `Aide-demo.html`。也可以克隆后打开 [demo 目录中的 HTML](demo/Aide-demo.html)。演示使用虚构数据，在当前页面中运行，刷新即重置。无需联网、账号或模型额度。

1. 在「项目分享」和「英语复习」间切换，查看每一步准备做什么。
2. 取消勾选「这次参考这条记忆」，比较开始时间、每日可用时长和预计天数。
3. 确认示例计划，完成第一步。查看下一步建议和进度变化。

登录自己的空间后，可编辑、停用或忘记记忆。选择「智能对话」可把当轮选中的记忆交给外部模型。模型起草计划后可以改名、增删步骤、移动顺序、调整用时。没有配置模型也能手动或快速拆分计划并写笔记。

| [长期记忆与专注时段](docs/assets/assistant/memories.png) | [写入待办前的预览](docs/assets/assistant/preview.png) |
| --- | --- |
| ![把时间习惯带入计划](docs/assets/assistant/memories.png) | ![确认三步安排](docs/assets/assistant/preview.png) |

<details>
<summary>浏览手机页、登录、对话和执行记录</summary>

<p>
  <img alt="手机首页" src="docs/assets/assistant/today-mobile.png" width="35%">
  <img alt="计划与待办时间线" src="docs/assets/assistant/plans-mobile.png" width="35%">
</p>

![登录](docs/assets/assistant/login.png)
![对话起始页，测试环境使用本机模拟服务](docs/assets/assistant/chat-start.png)
![计划详情、步骤和变更历史](docs/assets/assistant/detail.png)

</details>

## 在对话里办一件小事

[接入模型](docs/deployment.md#单独运行智能对话)后，登录并打开「智能对话 → 工具助手」。可以先在虚构账号上按顺序试这四句话。

| 发送 | 可以核对的结果 |
| --- | --- |
| `保存笔记：周会要演示新版本` | 点回执中的「查看记录」，检查保存的标题和正文 |
| `创建待办：明天下午三点彩排，优先级高` | 待办显示次日 15:00，按北京时间处理 |
| `明天有哪些未完成的待办？` | 看到匹配的标题，点开详情，把刚才的「彩排」标为完成 |
| `我今天完成了哪些待办？` | 查看今天做完的事项，包括提前完成的「彩排」。可切换到昨天，或改按到期日筛选 |

也可以点击输入框上的三个按钮，或输入 `/笔记`、`/待办`、`/查找`。快捷工具直接访问账号内的数据，模型限流时仍可用。想整理一段长文时，可以在编辑框点「AI 整理」，核对或恢复原文，再决定是否保存。工具模式的其他请求可能把上下文和工具结果发给配置的网关。

![对话里核对笔记和待办，查询卡片显示最近的匹配项。截图使用测试模型与虚构数据。](docs/assets/assistant/tool-chat.png)

<details>
<summary>手机上的日期、优先级和记录检索</summary>

<p>
  <img alt="在添加待办前核对北京时间" src="docs/assets/assistant/quick-todo-mobile.png" width="35%">
  <img alt="在手机上检查笔记与关联的待办" src="docs/assets/assistant/find-mobile.png" width="35%">
</p>

</details>

## 一次行动怎样落地

```mermaid
flowchart LR
  M["选定的记忆"] --> H["对话或 AI 拆解"]
  M --> W["可用时段"]
  H --> D["可编辑步骤"]
  T["模板或手写"] --> D
  D --> P["服务端排程预览"]
  W --> P
  P --> A{"本人确认"}
  A -->|通过| X[("SQLite 待办")]
  A -->|调整| D
  X --> N["完成步骤或交付笔记"]
  N --> S["按剩余进度给出建议"]
  S -->|重排| P
```

| 体验 | 技术选择 | 如何核验 |
| --- | --- | --- |
| 跨会话记忆 | 客户端按中文片段和置顶状态给出候选。服务端按登录身份校验每条引用的版本，最多 4 条 | 停用后，从另一个旧页面提交引用会被拒绝。只用时段不会发送记忆原文 |
| 计划执行 | 限定模型只提议结构化步骤。服务端按日期、时间预算、工作日和已有待办计算时间表 | 预览不写库。确认时再次排程并核对摘要，冲突后必须重新预览 |
| 对话工具 | 明确的单项指令走账号内工具。原生函数调用和经过校验的 JSON 工具选择可按部署配置 | 笔记或待办与回执在同一事务中写入。模型返回 200 却没有写入时保留核对入口 |
| 操作可追溯 | 计划标识、版本及任务状态校验配合 SQLite 写事务 | 重复确认不产生副本。保存笔记与完成步骤同时提交。仅未变动的整批待办可撤回 |
| 主动建议 | 按过期、正在进行、今天和下一时段排序。打开、回到应用、操作后及前台定期刷新 | 可暂停某计划当天的建议。关闭页面后不发送系统通知，日程使用北京时间 |
| 带到手机日历 | 从已确认的计划预览并下载未来步骤的 `.ics` 文件，可选提前 10 分钟提醒 | 默认隐藏步骤名称，不含记忆或笔记。需手动导入，后续调整不会自动同步 |

**可核验的例子**。一次真实网关抽测用了三次模型请求，依次验证记忆、计划、笔记。重复提交了同一个批准请求，最终查到 3 条待办，其中 1 条完成，并有 1 篇笔记。自动化测试使用固定本机上游和虚构账号，不依赖真实模型。见[验证口径](docs/quality.md)和[项目讲解](docs/portfolio.md)。

## 从演示到个人空间

| 目标 | 入口 | 数据如何保存 |
| --- | --- | --- |
| 快速体验 | [单文件演示](demo/Aide-demo.html) | 仅在当前页面中处理示例，导出的文件由你保管 |
| 在自己的电脑上使用 | [预编译运行包说明](docs/portable.md) | Python 3.11，首次安装依赖需要联网。默认使用 `data/aide.sqlite` |
| 自托管 | 下方核心版命令或[带 AI 的容器](docs/deployment.md#带-ai-的容器) | 服务只发布到本机回环地址。SQLite 保存在独立卷中 |
| 开发与扩展 | [本地开发、OCR、模型和 MCP](docs/deployment.md) | 单独配置数据目录、依赖和模型端点 |

在[分支构建记录](https://github.com/18haventgirl/Aide/actions/workflows/verify.yml?query=branch%3Afeature%2Faide-personal-agent)中打开最近一次成功的运行，登录 GitHub 后可下载 `Aide-3.0.0.zip`。构建产物保留 30 天，也可从源码执行 `python scripts/package_release.py --verify` 生成，需先构建前端。

### 用 Docker 运行核心版

```bash
git clone --branch feature/aide-personal-agent --single-branch https://github.com/18haventgirl/Aide.git
cd Aide
docker compose up -d --build --wait
docker compose exec aide python accounts.py create alex
```

按提示设置至少 12 位的密码。打开[个人空间](http://127.0.0.1:8000/login)或[示例空间](http://127.0.0.1:8000/try)。没有预置账号。首次登录后可以在「今天」写下想做的事，选择「记下来」或「拆成计划」。用 `docker compose stop` 停止服务并保留数据。

Windows 源码版安装 Python 3.11 和 Node.js 24.14+ 后，可在仓库根目录先运行 `.\start.bat create alex`，再运行 `.\start.bat`。macOS 和 Linux 对应使用 `python3.11 scripts/aide.py create alex` 和 `python3.11 scripts/aide.py`。


### 启用智能对话

Linux 自托管可选用[独立的网关镜像](docs/deployment.md#带-ai-的容器)。在运行时挂载密钥，保留单服务、只读根文件系统与原有数据卷。镜像无需本地模型权重。

按[配置指南](docs/deployment.md#单独运行智能对话)准备 Python 依赖、前端、个人账号和你授权的兼容网关。使用下列命令时以服务端隐藏输入方式提供密钥，保管库已注入环境变量时可省略 `--ask-key`。Windows 也支持[按账号加密保存密钥](docs/deployment.md#windows-加密保存网关密钥)。

```bash
python scripts/assistant.py --endpoint https://gateway.example/v1 --model tool-model --text-model text-model --ask-key
```

服务启动后打开[本机登录页](http://127.0.0.1:8010/login)。纯对话不调用工具。工具助手可读取个人资料或调用写入工具，请先核对网关和操作范围。批准预览针对行动计划，工具助手是另一条可直接执行的路径。日常规划不要求开启工具。避免将个人资料或密钥带入仓库。

## 健康档案

原有的健康记录与病历检索保留为独立工作区。[健康档案演示](http://127.0.0.1:8000/demo)使用 20 条虚构记录，支持返回原文、比较就诊和导出[复诊清单](docs/assets/studio/checklist.pdf)。个人助理首页不自动加载健康档案。仅在明确需要时使用另行配置的工具助手。

<details>
<summary>展开健康档案的操作路径、技术实现与检索评测</summary>

![病历时间线与检索结果](docs/assets/studio/overview.png)

1. 点击 **体温筛选**。14 次测量中有 4 次高于 37.5 ℃。换成“上周体温最高是哪天”，打开命中的测量记录。
2. 点击 **过敏史**，选择 **11/08 · 人工更正**。左侧显示本人补充的内容，右侧高亮更正前的原文。将它加入复诊清单。
3. 打开 **就诊对比**。11 月 15 日未记录原文诊断，因此该行标为“单侧缺失”。点击任一有内容的字段都能回查。
4. 去 **复诊清单** 添加近期摘要和一个问题。选择要带走的内容，下载 Markdown，或通过浏览器打印成 PDF。

也可以问“我应该吃什么药”。档案检索会说明能力范围，不给出处方。演示中的相对日期以最新一条样例记录为准。

| [原文与更正](docs/assets/studio/provenance.png) | [两次就诊逐项对比](docs/assets/studio/comparison.png) |
| --- | --- |
| ![高亮第 1 页第 7 行，明确区分人工更正](docs/assets/studio/provenance.png) | ![逐项显示 6 处文字不同和 1 处单侧缺失](docs/assets/studio/comparison.png) |

### 健康档案的处理路径

### 让引用跟着版本走

导入先形成草稿。确认时，文档、档案记录和历史版本在同一事务中提交。引用由 `记录 ID + 修订号 + 字段名` 定位。档案刷新时，工作区会移除已经失效的引用，避免旧清单悄悄引用新值。个人空间在确认打印或下载时会重新读取快照。若另一台设备已经更正了记录或移除了原文，本次导出会暂停，请用户重新核对。清单中的手写问题留在浏览器内。

### 在浏览器里回答可核对的问题

服务端按当前账号返回已确认字段的有限快照。浏览器在 Web Worker 中结合中文二元词、BM25 和字段意图，用倒数排名融合（RRF）合并候选。日期、测量单位和数值条件独立校验。比如搜索体温峰值时，备注里的数字不会参与排序。无法确认的复合条件会提示拆分。

### 把外部模型放在可选路径上

核心版可独立处理文本、DOCX 和文字 PDF。扩展环境支持本机 OCR、经确认的外部模型解析以及 Agent 对话。聊天使用同源 WebSocket，服务端绑定账号、限制并发、支持取消。默认 MCP 进程内运行，个人工具不向 MCP 客户端公开。启用外部模型会改变数据流向，请先阅读[使用边界](docs/deployment.md#模型与数据流向)。

使用自己的网关时，按[独立对话启动指南](docs/deployment.md#单独运行智能对话)接入模型，再用[可选的真实网关测试](docs/quality.md#真实网关的可选验证)核对流式回复、重连、取消和工具写入。

```mermaid
flowchart LR
    A["上传或粘贴"] --> B["提取原文与页行"]
    B --> C["核对草稿"]
    C --> D[("SQLite · 版本与历史")]
    E["日常测量"] --> D
    D --> F["当前账号的字段快照"]
    F --> G["Web Worker 检索"]
    G --> H["回看原文 / 比较就诊"]
    H --> I["复诊清单 · PDF / Markdown"]
    B -. "可选，用户确认目标" .-> J["外部解析服务"]
    J -.-> C
```

### 用可复现的结果评价检索

固定虚构档案有 20 条记录和 74 个可索引字段。下表来自[公开的 55 道开发回归题](ui/eval/questions.json)。两种模式共用日期、类型和越界处理规则。

| 检查项 | BM25 基线 | 字段检索 + BM25 + RRF |
| --- | ---: | ---: |
| 单字段问题首条命中目标版本与字段 | 23 / 30 | **30 / 30** |
| 多字段问题返回集合完全一致 | 2 / 5 | **5 / 5** |
| 档案中没有匹配记录时返回空结果 | 10 / 10 | 10 / 10 |
| 越界问题按预期停止检索 | 10 / 10 | 10 / 10 |

另有 24 份程序生成的档案、336 项日期与数值断言。以上数据用于发现回归，无法推断真实人群表现或临床准确率。[评测口径、局限和执行命令](docs/quality.md)包含原始题目、性能测量范围和失败样例。

</details>

## 阅读代码

| 想了解 | 从这里开始 |
| --- | --- |
| 记忆、主动建议与排程 | [前端领域逻辑](ui/src/assistant/domain.ts) · [时间窗分配](backend/service/services/assistant_schedule.py) |
| 从模型草稿到批准执行 | [输出约束](backend/service/services/assistant_generation.py) · [应用内事务](backend/service/services/assistant_service.py) · [路由](backend/api/assistant_api.py) |
| 工具与回执 | [指令识别](backend/service/services/record_commands.py) · [账号内操作](backend/service/services/record_tools.py) · [结构化工具协议](backend/agent/structured_tools.py) · [聊天回执](backend/api/websocket_api.py) |
| 回归与真实模型测试 | [并发与数据归属](backend/tests/test_personal_workspace.py) · [浏览器全流程](ui/e2e/personal-agent.mjs) · [限额抽测](scripts/smoke_live_chat.py) |
| 导入、文档核对和字段来源 | [解析模块](backend/medical_parser/) · [档案投影](backend/service/services/evidence_service.py) |
| 时间范围、数值过滤和重排 | [日期](ui/src/studio/query.ts) · [测量](ui/src/studio/measurement.ts) · [检索](ui/src/studio/search.ts) |
| 账号、流式响应和工具边界 | [会话](backend/core/auth_core/) · [WebSocket](backend/api/websocket_api.py) · [进程内 MCP](backend/agent/inprocess_mcp.py) |
| 发布和故障恢复 | [容器](Dockerfile) · [备份](backend/backup.py) · [验证流水线](.github/workflows/verify.yml) |

本分支整合了既有的[病历版面与解析](https://github.com/18haventgirl/Aide/tree/5225b8737cd3747b5768524bcb73cb2bc01b11d4)和[健康历史与资料检索](https://github.com/18haventgirl/Aide/tree/35dac5ba178a64969429ef35ac12a893e3e141ec)两条开发线。[版本记录](CHANGELOG.md)区分已有工作、本次新增能力与尚未验证的部分。较早的规划、评估与访谈文档保留作历史资料，启动和部署以本页及当前部署手册为准。

> Aide 用于整理和核对个人记录，不提供诊断、处方或急救服务。默认数据库、导出文件和备份未加密。使用真实数据前，请落实访问控制、加密存储、备份恢复与隐私审查。公网服务需单独配置 HTTPS 和严格的来源校验。
