# 验证记录与复现

[项目首页](../README.md) · [运行与恢复](deployment.md) · [验证流水线](../.github/workflows/verify.yml) · [五项远端任务](https://github.com/18haventgirl/Aide/actions/runs/52052062574)

基线记录对应 2026 年 12 月 27 日的 [`cbe3ca4`](https://github.com/18haventgirl/Aide/commit/cbe3ca49e28f9592722c1ffa93ec7941a84295c7)。所有产品演示与浏览器回归只使用虚构信息。测试数字分别来自不同层级，有重叠，不能相加作为总用例数。

## 3.0 个人助理

**2026-12-27，本机使用虚构账号和临时 SQLite。** 下面把固定响应的交互回归与真实网关抽测分开列出。后者需要模型额度，持续集成默认不向模型发出请求。

| 检查 | 可复现的结果 | 证据 |
| --- | --- | --- |
| 服务端 | Windows 扩展环境执行 377 项，371 项通过、6 项跳过。跳过项依赖未下载的历史来源资料 | [助理事务测试](../backend/tests/test_personal_workspace.py) · [配置检查](../backend/tests/test_assistant_profile.py) · [本机密钥测试](../backend/tests/test_windows_key.py) |
| 客户端 | 66 项通过，含客户端和个人助理 42 项、健康记录 6 项、档案工作区 18 项。ESLint 零警告，TypeScript 通过 | [助理逻辑](../ui/tests/assistant.test.mjs) · [前端回归](../ui/tests/frontend-regression.test.mjs) |
| 浏览器 | 320 至 1440 px 多档宽度。核心流程 9 个状态、个人助理 25 个状态接受 axe 所选规则检查 | [核心](../ui/e2e/studio.mjs) · [个人助理](../ui/e2e/personal-agent.mjs) |
| 真实模型 | 两轮完整流程均成功，另有一轮在计划阶段被拒。成功轮次每轮发出 3 次请求。核对到 3 条待办、其中 1 条完成、1 篇笔记。重复批准不会创建副本 | [限额测试](../scripts/smoke_live_chat.py) |
| 恢复 | 在新目录安装运行包，写入记忆、计划、待办、笔记和健康记录。备份恢复到另一文件，原会话失效 | [运行包](../scripts/smoke_release.py) · [独立数据卷与 HTTPS](../scripts/smoke_recovery.py) |
| 发布流水线 | [五项工作流](https://github.com/18haventgirl/Aide/actions/runs/52071210252)验证初版 3.0，包含 Windows 双启动器、OCR 和多种 MCP 传输 | [当前分支所有运行](https://github.com/18haventgirl/Aide/actions/workflows/verify.yml?query=branch%3Afeature%2Faide-personal-agent) |

[网关镜像](deployment.md#带-ai-的容器)增加独立的 Linux 容器任务。构建时不使用凭据，构建后挂载固定测试值，使用容器内的回环地址模拟网关。检查 UID 10001、只读根文件系统、真实服务的登录、流式传输、停止、工具写入、记忆起草、撤销会话和日志中的测试标记。另有[启动配置测试](../backend/tests/test_gateway_entry.py)覆盖无效网关、缺失密钥和权限错误。

### 容易遗漏的失败场景

- **上下文变化**。先选用记忆，再从其他页面修改或停用它。版本不符时拒绝旧引用，模型请求不应继续。填入时间偏好不等于选择发送原文。
- **并发和重试**。两个预览原先可以使用同一时段。第一份批准后，第二份需要重新安排。相同请求被重放时，待办数量保持不变。注入异常后核对数据库回滚。
- **改期**。先交付第一步，再改剩余步骤的开始时间。已完成步骤的时间和笔记不应变化，剩余步骤更新原待办。
- **记录与时区**。交付后在「我的记录」中回查正文，修改和清空标签，尝试检索与删除。更改独立待办的截止时间，再到「今天」核对。浏览器不在中国时，编辑框与日程仍使用同一北京时间。
- **密钥保存**。在 Windows 上运行 `python -m unittest discover -s backend/tests -p test_windows_key.py`。测试使用临时目录和虚构凭据，覆盖按地址区分、覆盖保护、显式轮换和损坏文件。Linux 跳过 DPAPI 调用。
- **导出日历**。浏览器使用美国时区，账号按北京时间排程。检查跨年转换、长中文和 emoji 折行、换行转义、默认匿名标题、提醒选项。下载前模拟另一个版本，确认文件没有生成。
- **工具和聊天**。纯对话禁用工具与交接。工具助手的写入检查以实际回执和账号中的数据为准。模拟上游失败、取消、重连与退出。额外测试两个 MCP 传输路径。
- **模型异常**。测试上游返回 HTTP 200，正文为不完整的计划。界面保留目标，错误提示不带上游原文。改用快速拆分后，模型请求数、计划数、待办数均不增加。
- **无障碍**。扫描项包括登录、空白和有数据的今天、记忆、会话、计划、执行和档案。自动化覆盖有限，仍需真人键盘和读屏试用。

### 只跑个人助理的回归

先按[部署说明](deployment.md#单独运行智能对话)安装依赖和编译前端。下列命令在仓库根目录执行。浏览器路径需要 Playwright Chromium，或指定 `AIDE_BROWSER_CHANNEL=chrome`。前两条固定本机测试上游，不读取实际用户的数据库。

```bash
python scripts/smoke_agents.py --browser
python scripts/smoke_agents.py --external
```

真实网关检查单独开启，以下命令**会消耗额度**。把示例域名和两个模型标识换成自己的配置。使用安全的终端提示输入密钥，环境变量已注入时去掉 `--ask-key`。也可按[Windows 存储说明](deployment.md#windows-加密保存网关密钥)保存后改用 `--stored-key`。

```bash
python scripts/smoke_live_chat.py --live --personal --endpoint https://gateway.example/v1 --model tool-model --text-model text-model --ask-key
```

每次完整流程最多三次请求，使用独立的临时账号与虚构内容，先在账号里保存随机代号，再通过新会话显式引用。下列时间只描述这些联网抽测，不用于推算可用率、长期准确率或性能承诺。其它工具测试还曾遇到限流和上游错误。

| 运行 | 记忆问答首段 | 计划完整耗时 | 笔记完整耗时 | 结果 |
| --- | ---: | ---: | ---: | --- |
| 首轮 | 27.84 秒 | 21.97 秒 | 7.22 秒 | 计划、交付与重复批准检查通过 |
| 凭据重启后 | 18.28 秒 | 17.91 秒 | 未发起 | 上游 HTTP 200，应用拒绝结果并返回 502。未进入批准流程 |
| 细化提示和错误分类后 | 28.36 秒 | 23.55 秒 | 11.39 秒 | 从 Windows 加密存储读取密钥，完整流程通过 |

失败轮次没有记录网关返回的原文，当时未区分响应不完整和步骤校验失败，无法断定具体原因。一次单独的计划复测也生成了 3 步。当前自检只允许输出预定义错误类别，例如 `plan_json`、`plan_shape`、`plan_duration` 和 `provider_stream`，不输出用户输入或模型正文。不会自动重试计费请求。

### 个人记录工具验证

使用临时数据库和合成账号。默认的 `python scripts/smoke_agents.py` 在回环地址启动测试上游，覆盖真实 SDK、WebSocket、持久化和回执，不需要外部模型。加 `--browser` 后再核对快捷输入、手机筛选、草稿恢复和刷新后的确认结果。加 `--external` 可检查独立 MCP 传输。

下列自检**单独消耗模型额度**。先用本机指令写入笔记和带北京时间的待办，再搜索随机代号，断言三个操作没有请求模型。随后只允许一次真实模型请求整理合成文案。检查草稿未写入，再重复提交同一条保存请求，检查两份结果指向同一行。

```bash
python scripts/smoke_live_chat.py --live --records --endpoint https://gateway.example/v1 --model tool-model --text-model text-model --ask-key
```

| 复现场景 | 验证方法和观察 |
| --- | --- |
| 快捷路径 | 一次本机 WebSocket 抽测中，笔记、待办、查询分别耗时约 60、30、30 毫秒。时间来自单轮隔离测试，包含数据库读写，不代表生产延迟 |
| 网关与工具 | 原生通道实测遇到 429 和 5xx。模型也曾给出 HTTP 200 但未调用工具，数据库中没有新增记录。服务端发送保存回执前必须看到写入结果 |
| 结构化工具协议 | 对支持流式文本的测试网关开启 `--tool-protocol structured` 后，单次提取笔记核对到一个 SDK 调用和一条真实记录。另一次完整对话抽测通过重连、停止、重新发送与保存检查，已完成的请求各约 13 至 29 秒。此模式会缓存决定直至校验完成 |
| 写入后故障 | 回环测试注入工具写入后的 503。数据库仍能读出该条笔记，消息提供可核对的回执。提交前失败不产生成功回执。再次打开已确认草稿时显示原记录链接 |
| 隔离与重试 | [账号与并发测试](../backend/tests/test_record_tools.py)覆盖重复请求、同一编号不同内容、删除后回查、跨账号访问、回滚、时区边界和过期状态。按请求标识去重，用户主动发送两次独立指令仍是两次操作 |
| 历史和写入范围 | [会话与工具测试](../backend/tests/test_chat_limits.py)覆盖重开会话时跳过快捷操作的原文和回执、拒绝在查询时写入、拒绝用模型猜测的编号修改已有记录 |
| 完成日期和到期日 | 在闰年 2 月 29 日 23:59:59 提前完成一条待办。跨过北京时间零点后，在「昨天完成」能找到，同一条不会混入「今天完成」或「今天到期」 |
| 不可信的模型输出 | [协议测试](../backend/tests/test_structured_tools.py)拒绝截断或有歧义的输出、未知函数、未获允许的参数以及模型传入的账号标识。纯对话没有工具和交接 |

## 健康档案回归

### 检索到底测了什么

[样例生成器](../backend/build_evidence_demo.py)通过项目的本地解析与字段投影生成[固定档案](../ui/src/studio/demo.json)。共有 20 条记录、74 个可索引字段。评测日期固定在 2026-11-15，便于重放“昨天”和“上周”。

[55 道中文为主的开发题](../ui/eval/questions.json)记录预期的 `记录 ID:修订号:字段名`。每条返回值都必须能在本轮索引中解析。检索结果按字段判定，命中正确记录但选错字段仍算错。

| 指标 | 计算方式 | BM25 | BM25 + 字段意图 + RRF |
| --- | --- | ---: | ---: |
| 首条命中 | 目标等于结果列表首项 | 23/30 | 30/30 |
| 前三命中 | 目标出现在前三项内 | 23/30 | 30/30 |
| 多字段集合完全命中 | 返回数量相等且包含全部目标 | 2/5 | 5/5 |
| 缺项处理 | 无返回字段且结果为 `no_match` | 10/10 | 10/10 |
| 越界处理 | 无返回字段且结果为 `out_of_scope` | 10/10 | 10/10 |

两组使用同一档案、分词、日期和类型范围、数值判断、极值计算与越界规则。BM25 基线关闭字段意图识别和对应的字段限制。混合方案增加字段候选和约束，按 `1 / (60 + rank)` 累计倒数排名分。两组差异同时包含候选选择与排序的变化，不能把全部提升单独归因于 RRF。

例如“上次脉搏多少”在样例中对应“静息心率”。只按关键词匹配容易漏掉该字段。混合方案先识别字段，再从有明确时间的测量中选取最近一次。“上次就诊的诊断”也不能因为最近一份没有记录，就拿更早的内容填补。

**局限**　这些问题和规则在开发过程中一同调整过。题目已公开，数据来自同一个虚构档案，未进行独立盲测。它们只能说明这组约定行为在当前版本成立，不能用作真实场景准确率、医疗安全性或模型能力证明。

### 日期和数值的独立校验

[生成式回归脚本](../ui/eval/calendar.mjs)构造 24 份档案，每份有 16 天、每天两次的测量和一条时间未知的干扰记录。每个样本从构造时的数组直接计算预期结果，检查 14 种问题的完整结果序列，共 **336 项断言**。覆盖跨月、闰日、日期乱序、同日多次、旧版单位、严格与包含边界、空集合，另外在备注里放入干扰数字。这里的 336 是断言数量。

趋势图展示每天最后一笔有时间依据的测量，用户可以回看同日记录。数值检索则遍历全部符合条件的测量。搜索“体温高于 37 或低于 36”时会提示拆分，不会静默放宽为普通关键词查询。体温筛选只处理摄氏度，心率只处理每分钟次数。

## 本机耗时

Windows x64，Intel Core i5-12400F，Node.js 24.14.0。对每个规模，将 30 道查找题与 5 道集合题各执行 25 轮，前 5 轮预热，剩余 700 次按最近秩计算分位数。下表报告 5 次独立 Node 进程的中位数。200 条的输入由同一批记录复制十份并重新分配 ID 得到。

| 索引规模 | 构建索引 | 热查询 P50 | 热查询 P95 | 5 轮 P95 范围 |
| --- | ---: | ---: | ---: | ---: |
| 20 条 / 74 字段 | 0.392 ms | 0.028 ms | 0.074 ms | 0.070–0.083 ms |
| 200 条 / 740 字段 | 3.021 ms | 0.144 ms | 0.527 ms | 0.505–0.620 ms |

计时只覆盖 Node 中的同步 `engine.search`。不包括请求、索引构建、Worker 启动与消息传输、DOM 渲染和文件读取。重复样例的词表多样性有限，不能代表真实档案、移动端或并发服务延迟。页面上的单次检索计时不等于此处的分位数。

## 2.0 历史检查

| 范围 | 实际验证 | 解释 |
| --- | --- | --- |
| Python 扩展环境 | 316 项，310 通过，6 跳过 | 含真实本地 OCR 和 8 类合成文件。具体跳过项见下文 |
| 前端 | ESLint 零警告、TypeScript 编译检查、51 项单测通过 | 客户端 27 项、健康记录 6 项、工作区 18 项 |
| 浏览器 | Chromium 流程和本机 Chrome 实测通过 | 搜索、移动端导入、来源核查、原件预览、跨标签页退出、导出时跨设备更正、取消与重试、Markdown 和 A4 PDF |
| 自动无障碍检测 | 7 个界面未报告所选规则的违规项 | axe 覆盖概览、来源、对比、复诊清单、手机概览、登录与解析。不能替代人工键盘与读屏验收 |
| 离线文件 | 断网打开、查询、导入、回查、导出、重置 | 确认未发起网络请求，压缩包只含一个与源码构建一致的 HTML |
| 模型与 MCP | 真实 SDK、HTTP、WebSocket、进程内与外部 MCP | 模型上游使用本机可控响应。核查目标变化、流式回复、取消、再次发送、工具交接与账号归属。没有测试真实商业模型效果或费用 |
| 容器与恢复 | [独立数据卷和 HTTPS 演练](https://github.com/18haventgirl/Aide/actions/runs/52052062574/job/160945203197)通过 | 验证 UID 10001、重建后账号、备份去会话、完整性、真实 TLS、受保护 Cookie、读回测量和退出失效 |
| Windows | [中文路径下的两套入口](https://github.com/18haventgirl/Aide/actions/runs/52052062574/job/160945203149) | 分别在带空格和汉字的目录中从源码与运行包安装，检查批处理和 PowerShell 启动脚本 |
| 依赖 | npm audit 报告从 31 项降到 0 项，pip-audit 对 22 个核心锁定包报告 0 项 | 仅代表执行时公告库的匹配结果，不覆盖所有可选依赖、基础镜像和应用逻辑 |

Python 的四项资料回放测试缺少与历史校验值一致的中文网页或渲染文本，涉及头痛原页两项、睡眠原文一项、三篇症状来源联合回放一项。另两项为 USDA 与 MedlinePlus 的旧版导入场景，受[中文资料准入策略](../backend/medical/data_registry.py)限制。当前测试会验证本地存在文件也不能启用这些导入。未将下载的资料、个人文件或模型权重打包分发。

[清单导出回归](../ui/e2e/studio.mjs)先模拟一次读取失败，确认可以重试，检查核对请求没有携带手写问题。随后延迟请求并取消打印，确认只有重新发起并通过检查后才会打印。最后在确认框保持打开的情况下，通过另一次 API 请求更正同一条记录。此时没有额外文件下载，失效的引用会从清单中移除。

核心版联调检查聊天能力已关闭。扩展版联调验证浏览器 Cookie 连接及非浏览器 Bearer 连接的 WebSocket 欢迎消息。两个本机配置各执行了 12 项客户端契约测试，均无跳过。CI 的精简与扩展作业依赖不同，OCR 样例在 Web 作业中另行生成，各作业的跳过数因此不同。

本机 Windows 在 Node.js 24.14.0 下使用 npm 10.9.8 复验了干净安装。机器上现有的 npm 11.9.0 安装在 `npm ci` 时出现内部 `minizlib` 与 `minipass` 依赖不兼容，因而通过 [`AIDE_NPM_CLI`](deployment.md) 选择了另一套已安装的 npm。该处理只影响当前进程，预编译包无须 npm。PowerShell 脚本在 PowerShell 7 下通过。若系统策略禁止运行脚本，可直接用 `start.bat`。

## 在源码目录复现

以下命令使用 Python 3.11 和 Node 24.14+，在仓库根目录的 POSIX shell 中运行。开始前不要指向真实数据库，临时目录只存放本次合成资料。Windows 使用 PowerShell 时，可直接在 `ui/` 执行相同的 npm 命令，其余命令按[流水线文件](../.github/workflows/verify.yml)设置对应的环境变量。

### 前端、基线与离线演示

```bash
cd ui
npm ci
npm run check
npm run eval:studio
node eval/evaluate.mjs --json
npm run build
npm run build:demo
npx --no-install playwright install --only-shell chromium
npm run test:demo
cd ..
python3.11 scripts/package_release.py --check-demo
python3.11 scripts/package_release.py --verify
```

运行 `node eval/evaluate.mjs --json` 可看到两组题目统计、具体漏检与当次时间分位数。重复五次可以核算表格的统计口径。若有意修改离线演示，请先重新构建并完成断网测试，再执行 `python3.11 scripts/package_release.py --update-demo`，检查并提交 `demo/` 下两份公开文件。

### 核心服务、8 类样例与浏览器

```bash
python3.11 -m venv .venv-ci
. .venv-ci/bin/activate
python -m pip install --only-binary=:all: --require-hashes -r backend/requirements-core.lock -r backend/requirements-test.lock
python -m pip install -r backend/requirements-test-ocr.txt
python -m pip check
export FIXTURES="$(mktemp -d)"
export PYTHON_DOTENV_DISABLED=1 DB_TYPE=sqlite SQLITE_PATH="$FIXTURES/test.sqlite"
export MEDICAL_PARSER_TEST_FIXTURES="$FIXTURES/formats"
python backend/tests/create_medical_parser_fixtures.py "$MEDICAL_PARSER_TEST_FIXTURES"
(cd backend && python build_evidence_demo.py --check)
(cd backend && PYTHONPATH=tests python -m unittest -v test_sessions test_backup test_evidence_studio test_health_record_api test_health_memory test_medical_parser test_conversation_deletion)
AIDE_SMOKE_PDF="$MEDICAL_PARSER_TEST_FIXTURES/matrix-20261009-native.pdf" python scripts/smoke.py --browser --artifacts output/playwright
```

生成图片和 PDF 需要中文字体，Ubuntu 验证环境使用 `fonts-noto-cjk`。八类样例为 TXT、DOCX、文字 PDF、混合 PDF、扫描 PDF、PNG、JPG、JPEG。它们检查具体文件与字段，无法保证任意医院版式可用。可用 `AIDE_BROWSER_CHANNEL=chrome` 指向已安装的 Chrome。

### 扩展回归与模型联调

接上节，在同一份隔离测试环境中增加 Agent 依赖。使用本地测试上游，无需设置真实 API 密钥。

```bash
python -m pip install -r backend/requirements-assistant.txt
python -m pip check
export CHROMA_PERSIST_DIR="$FIXTURES/chroma"
export OPENAI_AGENTS_DISABLE_TRACING=1 HF_HUB_OFFLINE=1
export LITELLM_LOCAL_MODEL_COST_MAP=True ANONYMIZED_TELEMETRY=False
(cd backend && python -m unittest discover -s tests -p 'test_*.py' -v)
python scripts/smoke_agents.py --browser
python scripts/smoke_agents.py --external
```

用 `npm audit`（在 `ui/` 中）和 `pip-audit --disable-pip --require-hashes -r backend/requirements-core.lock`（需单独安装 pip-audit）复核依赖公告。公告库与软件版本变化时应重新评估，不能把一次通过作为长期保证。

### 2.0 智能对话增量回归

在上述基线上增加聊天中断、同秒消息排序、工具回执和启动配置测试后，扩展环境共执行 328 项，322 项通过，仍跳过上述 6 项。前端单元测试通过 53 项，分别为客户端 29 项、健康记录 6 项、工作区 18 项。浏览器测试另外检查服务报错后的草稿、刷新后重试、没有调用工具时不生成回执，以及成功保存笔记的回执能否随历史恢复。

通过桌面浏览器向真实网关发送合成消息，并在 390 像素视口刷新后核对了同一条已保存回复。使用独立临时库做 WebSocket 抽测时，观察到流式回复、断线后恢复上下文、停止、后续提问，以及通过工具实际保存一条合成笔记。复测也遇到过上游 5xx、限流、超时和模型只给文字答复却未调用工具的情况。各次结果不能合并为稳定性承诺。对话测试的判断依据包括事件、历史记录和笔记列表，避免以模型口头确认代替数据核对。

### 真实网关的可选验证

先运行上节的本机联调。它会模拟上游 503，检查错误详情不会出现在页面上，验证停止、草稿保护、手动重发和窄屏刷新，并核对后续请求中没有上一条中止或失败的指令。它还检查纯对话没有任何工具或任务交接，切换模式时不会覆盖输入草稿。此步骤无需付费模型。

接入自己的服务后，可以在仓库根目录、安装了 Agent 依赖的环境中单独执行以下命令。请先构建 `ui/dist`。浏览器路径另需安装前端依赖和 Playwright Chromium，或指定 `AIDE_BROWSER_CHANNEL=chrome`。将示例地址和模型替换为账号可用值。`--live` 允许消耗模型额度，默认 CI 不运行这两项。

```bash
python scripts/smoke_live_chat.py --live --endpoint https://gateway.example/v1 --model your-model --ask-key
python scripts/smoke_live_chat.py --live --browser --endpoint https://gateway.example/v1 --model your-model --ask-key
```

两项测试各自创建临时数据库和虚构账号。第一项始终检查工具助手，最多发出 10 次模型请求，验证 WebSocket 流与最终文本一致、断线重连后能记住代号、停止后再发消息、定向调用笔记工具、仅保存一条虚构笔记和退出失效。第二项最多发出 2 次模型请求，验证桌面登录、真实对话、390 像素视口刷新后只有一条相同回复和退出。可为第二条命令追加 `--text-model your-text-model` 来检查纯对话。浏览器子进程不接收模型密钥。请求次数上限不能保证固定费用。

检查返回状态、首段响应时间和失败阶段。若出现 429、5xx 或超时，先对照测试上游结果，再检查所选模型的可用性和额度。真实模型可能不遵循检查指令，网关也可能间歇失败。一次成功只能说明当次路径可用，不能推断长期可用率、模型准确性或临床有效性。
