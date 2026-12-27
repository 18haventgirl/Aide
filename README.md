# Aide · 能回到原文的个人健康档案

[![Verify Aide](https://github.com/18haventgirl/Aide/actions/workflows/verify.yml/badge.svg?branch=feature%2Faide-evidence-studio)](https://github.com/18haventgirl/Aide/actions/workflows/verify.yml?query=branch%3Afeature%2Faide-evidence-studio)

上次复诊时的过敏史，哪些是病历原文，哪些是自己后来补的？Aide 把病历、日常测量和个人记录放在同一条时间线上。点开一个答案，可以核对它来自哪次就诊、哪一行原文，以及后来改过什么。

**[下载离线演示](https://github.com/18haventgirl/Aide/raw/refs/heads/feature/aide-evidence-studio/demo/Aide-demo.zip)** · [查看一页复诊清单](docs/assets/studio/checklist.pdf) · [部署与恢复](docs/deployment.md) · [评测与复现](docs/quality.md) · [一页项目介绍](docs/assets/studio/portfolio.pdf) · [项目讲解](docs/portfolio.md)

![Aide 真实界面。左侧是两周体温趋势和时间线，右侧按时间列出三次就诊的咳嗽记录。](docs/assets/studio/overview.png)

## 一分钟走完一次复诊准备

解压后，用桌面浏览器打开 `Aide-demo.html`。文件约 434 KiB，无需安装、登录或模型密钥。也可以克隆仓库，直接打开 [demo 目录里的 HTML](demo/Aide-demo.html)。演示内置 20 条虚构记录，断网可用，刷新后重置。请勿输入真实个人信息。

1. 点击 **体温筛选**。14 次测量中有 4 次高于 37.5 ℃。换成“上周体温最高是哪天”，打开命中的测量记录。
2. 点击 **过敏史**，选择 **11/08 · 人工更正**。左侧显示本人补充的内容，右侧高亮更正前的原文。将它加入复诊清单。
3. 打开 **就诊对比**。11 月 15 日未记录原文诊断，因此该行标为“单侧缺失”。点击任一有内容的字段都能回查。
4. 去 **复诊清单** 添加近期摘要和一个问题。选择要带走的内容，下载 Markdown，或通过浏览器打印成 PDF。

也可以问“我应该吃什么药”。档案检索会说明能力范围，不给出处方。演示中的相对日期以最新一条样例记录为准。

| [原文与更正](docs/assets/studio/provenance.png) | [两次就诊逐项对比](docs/assets/studio/comparison.png) |
| --- | --- |
| ![高亮第 1 页第 7 行，明确区分人工更正](docs/assets/studio/provenance.png) | ![逐项显示 6 处文字不同和 1 处单侧缺失](docs/assets/studio/comparison.png) |

<details>
<summary>查看手机端、数值检索和个人空间的 PDF 核对界面</summary>

<p>
  <img alt="移动端健康概览" src="docs/assets/studio/mobile.png" width="32%">
  <img alt="移动端导入前核对病历" src="docs/assets/studio/import-mobile.png" width="32%">
</p>

![浏览器内按数值查找体温](docs/assets/studio/filtered.png)

![个人空间中并排查看真实渲染的虚构测试 PDF 与可修改的字段](docs/assets/studio/pdf-review.png)

</details>

## 从演示到个人空间

| 目标 | 入口 | 数据如何保存 |
| --- | --- | --- |
| 快速体验 | [单文件演示](demo/Aide-demo.html) | 仅在当前页面中处理示例，导出的文件由你保管 |
| 在自己的电脑上使用 | [预编译运行包说明](docs/portable.md) | Python 3.11，首次安装依赖需要联网。默认使用 `data/aide.sqlite` |
| 自托管 | 下方 Docker Compose 命令 | 服务只发布到本机回环地址。SQLite 保存在独立卷中 |
| 开发与扩展 | [本地开发、OCR、模型和 MCP](docs/deployment.md) | 单独配置数据目录、依赖和模型端点 |

在[分支构建记录](https://github.com/18haventgirl/Aide/actions/workflows/verify.yml?query=branch%3Afeature%2Faide-evidence-studio)中打开最近一次成功的运行，登录 GitHub 后可下载 `Aide-2.0.0.zip`。构建产物保留 30 天，也可从源码执行 `python scripts/package_release.py --verify` 生成，需先构建前端。

### 用 Docker 运行核心版

```bash
git clone --branch feature/aide-evidence-studio --single-branch https://github.com/18haventgirl/Aide.git
cd Aide
docker compose up -d --build --wait
docker compose exec aide python accounts.py create alex
```

按提示设置至少 12 位的密码。打开[个人空间](http://127.0.0.1:8000/login)或[示例空间](http://127.0.0.1:8000/demo)。没有预置账号。首次登录后可以记录一次测量，也可以在“病历解析”中选择示例文本，核对并确认后再回到概览检索。用 `docker compose stop` 停止服务并保留数据。

Windows 源码版安装 Python 3.11 和 Node.js 24.14+ 后，可在仓库根目录先运行 `.\start.bat create alex`，再运行 `.\start.bat`。macOS 和 Linux 对应使用 `python3.11 scripts/aide.py create alex` 和 `python3.11 scripts/aide.py`。

## 三个关键设计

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

## 用可复现的结果评价检索

固定虚构档案有 20 条记录和 74 个可索引字段。下表来自[公开的 55 道开发回归题](ui/eval/questions.json)。两种模式共用日期、类型和越界处理规则。

| 检查项 | BM25 基线 | 字段检索 + BM25 + RRF |
| --- | ---: | ---: |
| 单字段问题首条命中目标版本与字段 | 23 / 30 | **30 / 30** |
| 多字段问题返回集合完全一致 | 2 / 5 | **5 / 5** |
| 档案中没有匹配记录时返回空结果 | 10 / 10 | 10 / 10 |
| 越界问题按预期停止检索 | 10 / 10 | 10 / 10 |

另有 24 份程序生成的档案、336 项日期与数值断言。以上数据用于发现回归，无法推断真实人群表现或临床准确率。[评测口径、局限和执行命令](docs/quality.md)包含原始题目、性能测量范围和失败样例。

## 阅读代码

| 想了解 | 从这里开始 |
| --- | --- |
| 导入、文档核对和字段来源 | [解析模块](backend/medical_parser/) · [档案投影](backend/service/services/evidence_service.py) |
| 时间范围、数值过滤和重排 | [日期](ui/src/studio/query.ts) · [测量](ui/src/studio/measurement.ts) · [检索](ui/src/studio/search.ts) |
| 账号、流式响应和工具边界 | [会话](backend/core/auth_core/) · [WebSocket](backend/api/websocket_api.py) · [进程内 MCP](backend/agent/inprocess_mcp.py) |
| 发布和故障恢复 | [容器](Dockerfile) · [备份](backend/backup.py) · [验证流水线](.github/workflows/verify.yml) |

本分支整合了既有的[病历版面与解析](https://github.com/18haventgirl/Aide/tree/5225b8737cd3747b5768524bcb73cb2bc01b11d4)和[健康历史与资料检索](https://github.com/18haventgirl/Aide/tree/35dac5ba178a64969429ef35ac12a893e3e141ec)两条开发线。[版本记录](CHANGELOG.md)区分已有工作、本次新增能力与尚未验证的部分。较早的规划、评估与访谈文档保留作历史资料，启动和部署以本页及当前部署手册为准。

> Aide 用于整理和核对个人记录，不提供诊断、处方或急救服务。默认数据库、导出文件和备份未加密。使用真实数据前，请落实访问控制、加密存储、备份恢复与隐私审查。公网服务需单独配置 HTTPS 和严格的来源校验。
