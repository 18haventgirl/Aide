# Aide 3.0 部署与恢复

[回到项目](../README.md) · [本地运行包](portable.md) · [验证清单](quality.md) · [变更记录](../CHANGELOG.md)

Aide 面向个人和小规模自托管场景。建议先用虚构资料走完导入、更正、备份和恢复，再决定是否接入真实数据。当前部署单进程使用 SQLite，任务取消、登录限速和并发控制都在进程内。多副本、共享网络盘和多进程写入未纳入交付范围。

## 先选运行方式

| 方式 | 依赖 | 保存位置 | 能力 |
| --- | --- | --- | --- |
| [离线演示 ZIP](../demo/Aide-demo.zip) | 现代浏览器 | 当前页面内存 | 个人助理排程与交付演示、虚构档案检索、对比、模拟导入和导出 |
| [本地运行包](portable.md) | Python 3.11 | `data/aide.sqlite` | 记忆、计划、日历文件、待办、笔记和健康档案 |
| 本地源码 | Python 3.11、Node.js 24.14+ 和 npm | `data/aide.sqlite` | 同上，可重建网页 |
| Docker Compose | 支持 `--wait` 的 Compose v2 | `archive` 卷内的 `/data/aide.sqlite` | 单服务、回环端口、健康检查 |
| [带 AI 的容器](#带-ai-的容器) | Linux amd64、Compose v2 和兼容的 HTTPS 网关 | 同一项目的 `archive` 卷 | 流式对话、工具助手、选用记忆、AI 拆解和笔记起草 |
| 独立扩展环境 | Python 3.11 和按需安装的依赖 | `SQLITE_PATH` | OCR、模型解析、Agent 与 MCP 可分别启用 |

运行包和本地启动器强制使用本地解析，关闭 Agent，忽略开发环境的 `.env`。核心镜像内没有 OCR 或模型 SDK。需要智能对话时可以选择网关镜像，OCR 和文档模型解析需要下文的独立环境。

## 本地运行

从当前分支根目录执行。以下 POSIX 命令中的 `python3.11 scripts/aide.py`，在 Windows 可替换为 `.\start.bat`。路径包含空格时请加引号。

```bash
python3.11 scripts/aide.py setup
python3.11 scripts/aide.py check
python3.11 scripts/aide.py create alex
python3.11 scripts/aide.py serve
```

首次启动自动安装带哈希校验的核心依赖到 `.venv-core`，源码版在缺少构建产物时构建 UI。`check` 验证模块、配置和前端入口。服务在前台运行，Ctrl+C 停止。在另一终端用 `python3.11 scripts/aide.py status` 检查实际服务与数据库。

- 打开 [助理示例](http://127.0.0.1:8000/try)、[档案示例](http://127.0.0.1:8000/demo) 或 [登录](http://127.0.0.1:8000/login)。本地服务只监听 `127.0.0.1`。端口占用时在启动与状态命令中都加 `--port 8010`。
- `create alex` 和 `reset alex` 使用不回显的交互输入。密码支持 12–256 个字符。重设密码撤销该账号的所有现有会话。`--password-stdin` 仅用于可信管道，不要把密码写进命令行、脚本或仓库。
- 数据目录可由 `--data-dir` 或 `AIDE_DATA_DIR` 固定。创建账号、启动、重置和备份必须指向同一目录。
- 更新源码后，若锁文件变化，先在 `ui/` 中执行 `npm ci`。随后回到根目录重新运行 `setup` 以重建页面。源码和预编译包分别放在独立目录，避免混用旧的静态文件。

如果本机有多套 Node.js，可把 `AIDE_NPM_CLI` 设置为一套可信 npm 安装中 `bin/npm-cli.js` 的绝对路径，再运行 `setup`。启动器会使用当前环境的 Node.js 运行指定的 npm，不会替换全局工具。此选项只对从源码构建网页有效。

## Docker 与 HTTPS

### 本机验证

```bash
docker compose config --quiet
docker compose up -d --build --wait
docker compose exec aide python accounts.py create alex
curl -fsS http://127.0.0.1:8000/api/health
docker compose ps
```

[基础配置](../compose.yaml)只发布 `127.0.0.1:8000`。可用 `AIDE_PORT` 更换宿主端口。镜像固定 Node 和 Python 基础镜像摘要，安装锁定的核心依赖，以 UID 10001、只读根文件系统运行，只有数据卷和临时目录需要写权限。服务名为 `aide`。现有挂载目录需要为容器用户提供读写权限，避免给所有本机用户开放权限。

### 生产模式

准备独立域名和 HTTPS 反向代理。下面假设代理在宿主机运行。将样例域名换成真实站点，保留协议和非默认端口，去掉路径、查询串和末尾斜线。请保持同一个 Compose 项目名，避免意外连接空卷。

```bash
export AIDE_PUBLIC_ORIGIN=https://aide.example.com
export AIDE_IMAGE_TAG="$(git rev-parse --short=12 HEAD)"
docker compose -f compose.yaml -f compose.production.yaml config --quiet
docker compose -f compose.yaml -f compose.production.yaml up -d --build --wait
docker compose -f compose.yaml -f compose.production.yaml exec aide python accounts.py create alex
```

生产命令始终同时指定基础文件和生产文件，网关版还要加上 `compose.gateway.yaml`。仅执行基础配置会还原为本机开发模式。应用检查 HTTPS 来源并关闭在线 API 文档，但 TLS 在代理层终止。不要将容器端口直接暴露到公网。

仓库提供 [Caddyfile](../deploy/Caddyfile)。给 **Caddy 进程** 配置同一个 `AIDE_PUBLIC_ORIGIN`，宿主机代理默认转发到 `127.0.0.1:8000`。若修改了本机端口，同时设置 `AIDE_UPSTREAM`。先运行 `caddy validate --config deploy/Caddyfile --adapter caddyfile`，再在已有代理管理流程中加载。已有 Caddy 站点应合并站点配置，避免覆盖其他服务。证书签发及存储按 [Caddy 自动 HTTPS 文档](https://caddyserver.com/docs/automatic-https) 配置。[反向代理](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)可处理 WebSocket 升级。

在代理上限制不可信流量和请求体大小，核对访问日志的脱敏与保存期限。应用层默认不信任转发地址，代理后的请求可能共享同一个登录限速配额。需要多租户或大流量时，应先在可信网关设计按来源限流与配额策略。

### 带 AI 的容器

[网关配置](../compose.gateway.yaml)在同一个服务上选择 [Dockerfile](../Dockerfile) 中的 `gateway` 构建目标。面向 Linux amd64，使用带哈希的[独立依赖锁](../backend/requirements-gateway.lock)，包含文本对话、OpenAI 兼容的工具调用和进程内 MCP。使用本地规则解析文档，不带 OCR、向量库或本地推理框架。涉及额外知识库的问题不能据此获得检索证据。默认的 `docker compose up` 仍然运行核心版。

1. 先完成上面的域名、HTTPS 反向代理和备份配置。使用支持流式 Chat Completions 的网关。默认工具模型需要支持函数调用。对可稳定生成 JSON 的文本模型，也可显式配置 `AIDE_TOOL_PROTOCOL=structured`。生产模式下网关基址必须为 HTTPS，包含 API 路径，不能包含账号、查询参数或片段。
2. 让服务器上的凭据管理工具把网关密钥写到仓库外的文件中，例如 `/etc/aide/model.key`。文件仅含一行非空 ASCII 密钥，不含变量名、引号或空格。容器内的 UID 10001 需要能读取它。常规 Linux Docker 可用仅该 UID 可读的 `0400` 文件，启用用户映射时请按实际映射授权。不要把密钥值写进 Compose、命令行、镜像、版本库或构建变量。
3. 在仓库根目录运行下面的 Bash 示例。替换示例域名、模型标识与文件路径。项目名称和卷名保持不变。切换已有部署前先做备份，再用同一个项目替换当前服务。已建账号可跳过最后一行。

```bash
export AIDE_PUBLIC_ORIGIN=https://aide.example.com
export AIDE_IMAGE_TAG="$(git rev-parse --short=12 HEAD)"
export AIDE_GATEWAY_URL=https://gateway.example/v1
export AIDE_TOOL_MODEL=your-tool-model
export AIDE_TOOL_PROTOCOL=native
export AIDE_TEXT_MODEL=your-text-model
export AIDE_GATEWAY_KEY_FILE=/etc/aide/model.key

gateway=(docker compose -f compose.yaml -f compose.gateway.yaml -f compose.production.yaml)
"${gateway[@]}" config --quiet
"${gateway[@]}" up -d --build --wait --wait-timeout 120
"${gateway[@]}" exec aide python accounts.py create alex
```

[Compose secrets](https://docs.docker.com/compose/how-tos/use-secrets/) 将文件挂载为 `/run/secrets/aide_model_key`。[启动入口](../deploy/gateway_entry.py)先校验两个模型和目的地址，再读取文件供应用进程使用。容器配置中不设置 `OPENAI_API_KEY`。这类[本机文件挂载](https://docs.docker.com/reference/compose-file/services/#secrets)依赖宿主机权限，宿主机管理员和有同等进程权限的程序仍可读取。服务器不会读取或上传个人电脑上的 Windows 加密凭据。

- **首次检查**。登录后核对对话界面的网关来源和模式，用虚构问题确认流式回复，选取一条测试记忆后拆解计划。未经确认不产生待办。想验证工具写入时，再切换至工具助手，核对写入回执和实际笔记。真实网关测试消耗额度。不要把真实密钥用在持续集成的合成测试中。
- **轮换**。由服务器凭据工具更换源文件，执行 `"${gateway[@]}" up -d --force-recreate --wait` 重新挂载，验证一轮对话后撤销旧密钥。停止使用 `"${gateway[@]}" stop`。备份和恢复时沿用相同的配置组合与项目名，数据卷不包含密钥。
- **回退**。仅使用 `compose.yaml` 与 `compose.production.yaml` 重建同名服务即可退回无对话的核心版。无需删除数据卷。有数据迁移时先核对版本兼容性。

### 上线验收

- 通过正式域名请求 `/api/health`，预期 `status` 和 `database` 都为 `healthy`。该探针执行数据库查询，无法证明磁盘可写、OCR 可用或外部模型在线。
- 未登录直接访问 `/api/evidence` 应得到 401。跨来源写入应得到 403。检查登录响应使用 `__Host-aide`，带 `Secure`、`HttpOnly` 和 `SameSite=Strict`。退出后旧会话应失效。
- 用虚构记录验证创建、更正、回查、清单导出和容器重建后的持久性。核对 [Actions 验证流程](../.github/workflows/verify.yml)中对独立恢复卷和 HTTPS 的检查。
- 建立错误率、存储余量、备份时效、恢复结果及证书到期监测。故障定位可记录 `X-Request-ID` 和错误类型，避免保存请求正文、Cookie、原件或模型上下文。

## 备份与恢复

快照含密码哈希、草稿、提取原文、历史版本和其他个人记录。**数据库、备份和下载的清单都是明文文件**。使用受控的加密存储，在不同故障域保留副本。备份命令使用 SQLite 在线备份 API，包含已提交的 WAL 变更，清除登录会话，检查表结构、完整性和外键。只恢复来历可信的本系统备份。

### 本地目录恢复

```bash
python3.11 scripts/aide.py backup before-upgrade.sqlite
.venv-core/bin/python backend/backup.py verify before-upgrade.sqlite
mkdir restored-data
.venv-core/bin/python backend/backup.py restore before-upgrade.sqlite restored-data/aide.sqlite
python3.11 scripts/aide.py serve --data-dir restored-data --port 8011
```

Windows 直接参考[运行包中的 PowerShell 命令](portable.md#恢复到新目录)。目标文件必须不存在，父目录应已创建且支持硬链接。恢复先写到独立临时目录，校验合格后再发布。保留旧目录，确认新版数据后再切换。

### 用新数据卷演练

以下命令使用 POSIX shell。示例从本机 Compose 服务备份，生产服务请沿用上文对应的配置组合、相同的源项目名与环境变量。请给每次备份和恢复项目取新名称。

```bash
umask 077
docker compose exec -T aide python backup.py create /data/before-upgrade.sqlite
docker compose exec -T aide python backup.py verify /data/before-upgrade.sqlite
docker compose cp aide:/data/before-upgrade.sqlite ./before-upgrade.sqlite
export AIDE_PORT=8011
docker compose -p aide-restore run --rm -T --no-deps aide python backup.py restore - /data/aide.sqlite < before-upgrade.sqlite
docker compose -p aide-restore up -d --no-build --wait
curl -fsS http://127.0.0.1:8011/api/health
```

恢复进程只从标准输入读取备份，不需要宿主机目录挂载。检查新实例的账号、最后几条记录、原文定位和清单。此处默认在回环地址演练。正式切换前先暂停写入，做最后一次快照，在全新的项目卷中按生产配置重做恢复，再切换代理。**切勿在有业务数据的项目上运行 `docker compose down -v`**。CI 中的删卷操作仅针对本次创建的临时测试项目。

恢复不会复活登录会话，但会恢复快照时的密码哈希。根据快照时间重设受影响账号的密码。备份不含代码、TLS 证书、外部模型配置或外部知识库。保留对应的镜像摘要、提交、配置和密钥版本，以便回退。旧版共享用户编号不会自动归属新账号，旧数据应在副本上单独核对归属与兼容性。

## 个人助理的启用和升级

- 首次使用 3.0 前备份并验证原数据库，停止旧进程。让同一版本的前端、后端一起启动。新建的记忆、计划、步骤与事件表沿用当前账号归属。不会把旧对话、笔记、档案或过去的用户资料自动导入记忆库。
- 登录后先用虚构内容新建一条偏好、一份手动计划。确认前核对待办为空，确认后核对每个步骤只有一项待办。交付一篇笔记后重新登录，检查该步骤及笔记。恢复演练后重复读回。
- 服务端按北京时间排程。避开本账号已有计划以及未完成且有未来到期时间的待办。没有时长的独立待办只为其截止前 15 分钟预留时间。未连接外部日历，无法推断实际忙闲。
- 在「行动计划」进入已批准的计划，选择「导出到日历」。只导出未开始、未完成且仍有时间的步骤。浏览器重新读取计划并在本地生成 [iCalendar](https://www.rfc-editor.org/rfc/rfc5545.html) 文件，时间转换为 UTC。默认以“专注时间”代替标题。勾选后，可在提醒时刻尚未到来的情况下附加提前 10 分钟的提醒。导入和实际提醒由日历客户端决定，不会回写或持续同步。改期后先处理旧项目，避免重复导入。
- 服务的主动建议只在使用 Aide 时更新，进入前台、完成操作或每分钟重新读取。无需启动后台模型任务。首页允许静音当前计划到次日。静音不会更改导出的文件。
- 记忆的停用或删除只影响后续选用，不会移除已经存在的回复、笔记、导出内容和备份。模型提供方已经收到的请求遵循该服务的保留政策。

## 模型与数据流向

核心检索只在浏览器中处理提问。个人空间仍需将录入数据和上传内容发送至自己的 Aide 服务器。页面取得当前账号最近最多 200 条记录、20 万个字段值字符的快照，按需读取原文。索引不包含单独的姓名、年龄、文件名或聊天原文，但自由文本仍可能包含个人信息。请勿将其视为匿名数据。

| 路径 | 开关与依赖 | 数据边界 |
| --- | --- | --- |
| 本地解析 | 默认 `AIDE_PARSER_MODE=local` | 服务器识别同一行带标签的字段，无法确定的内容留给用户核对。支持文本、TXT、DOCX 和文字 PDF |
| 本地 OCR | 加装 `requirements-medical-parser-ocr.txt` | 在服务器 CPU 识别图片、扫描页和混合 PDF。入口最大 10 MiB、PDF 最多 12 页、提取文本最多 40,000 字符 |
| 外部解析 | `AIDE_PARSER_MODE=provider` 与 `requirements-provider.txt` | 用户确认目标服务与模型后，提取文本可能发送至该端点。修改模型或端点后旧确认不再适用 |
| 长期记忆与规划 | 核心版内置 | 保存到当前账号。关键词匹配和时间偏好提取在浏览器内完成。快速拆分、预览、写入和本地日历文件不调用模型 |
| 纯对话 | `--text-model` 与 `requirements-assistant.txt` | 当前消息、部分历史和本轮选用的记忆原文发往配置的模型，不提供工具 |
| AI 拆解和笔记初稿 | `AIDE_ENABLE_AGENTS=true` 与 `requirements-assistant.txt` | 同一网关。优先使用纯对话模型，未配置时使用默认模型。发送目标和选用的记忆。拆解时提供每日分钟数，起草笔记时提供当前步骤。没有工具调用，写入需另行确认 |
| 快捷记录 | 登录后的 `/api/assistant` 记录接口 | 只读写当前账号的笔记和待办。直接识别的指令在聊天历史中可见，后续模型对话会跳过这些轮次。点击「AI 整理」才将编辑框里的标题和正文作为独立起草请求提交给模型 |
| 对话工具 | `AIDE_ENABLE_AGENTS=true` 与 `requirements-assistant.txt` | 消息、相关对话历史和工具结果可能发送至模型。天气、新闻等工具可能另行访问外部来源 |

使用个人空间的打印和下载按钮时，浏览器会再读一次当前账号的快照，逐项核对修订、日期、数值、来源和原文行号。读取失败时可重试，发现更正时请先复核。核对请求不上传清单或手写问题。检查只反映读取时的状态，不锁定后续修改。浏览器自带的页面打印、截图和已经保存的文件不受此检查约束。

文档解析完成会持久化草稿和提取原文，确认后才计入档案。服务器不将上传二进制作为原件库长期留存。版本历史、备份和先前导出的文件可能仍有更正或删除前的内容。使用真实资料前，请制定明确的留存、清理和授权规则。

### 单独运行智能对话

请在源码仓库根目录执行，使用 Python 3.11、Node.js 24.14+ 和 npm。准备一个支持 Chat Completions、流式输出和函数调用的模型。以下以 PowerShell 为例。首次执行 `create` 会准备核心环境和缺失的前端产物，随后提示设置本地登录密码。登录密码与模型密钥分开管理。

```powershell
py -3.11 scripts/aide.py create alex --data-dir data/assistant
py -3.11 -m venv .venv-assistant
.\.venv-assistant\Scripts\python.exe -m pip install -r backend/requirements-assistant.txt
.\.venv-assistant\Scripts\python.exe -m pip check
.\.venv-assistant\Scripts\python.exe scripts/assistant.py --endpoint https://gateway.example/v1 --model your-model --text-model your-text-model --ask-key
```

将示例地址和模型替换为自己账户中可用的值。命令先显示目标站点和模型，再提示隐藏输入 API 密钥。也可将 `OPENAI_API_BASE_URL`、`OPENAI_CHAT_MODEL` 和 `OPENAI_API_KEY` 注入服务进程，直接执行 `python scripts/assistant.py`。启动器不自动加载 `.env`，不接受在 URL 中放入凭据。重新启动只需执行最后一条启动命令。更新源码后可在 `ui/` 下执行 `npm ci` 和 `npm run build` 重建页面。

使用 `--tool-protocol native`（默认）时，网关处理原生函数调用。若兼容网关能稳定生成 JSON 但无法执行原生函数调用，可在上面的命令追加 `--tool-protocol structured`，或给 OpenAI 兼容适配器设置 `AIDE_TOOL_PROTOCOL=structured`。可以将两个模型名都设成同一个已经验证的模型。此模式会把当前可用工具的说明与参数结构加入请求，等待完整的单个 JSON 决定，再由服务端核对工具、参数及账号。一次请求只接受一个决定，连续操作可产生多次模型请求。普通文本对话仍可逐段显示。系统不会自动更换网关、切换协议或重试扣费请求。

以上命令通过 `--text-model your-text-model` 将纯对话和工具操作分开。也可设置 `AIDE_TEXT_CHAT_MODEL`。它和工具模型共用同一个网关与密钥，仅支持默认的 OpenAI 兼容适配器。两种模型都由服务端配置，浏览器只选择模式。

- 同时配置两者时，打开或刷新页面后默认「纯对话」。此模式没有工具或任务交接，也不把账号资料放入模型提示。
- 需要操作笔记、待办等功能时，选择「工具助手」再发送。此模式可以直接执行获准的写入，使用前请确认已选择正确的网关。既不传 `--text-model` 也不设置 `AIDE_TEXT_CHAT_MODEL` 时保持单一工具模式。
- 切换不会立即发出请求，也不会自动重试。下一次发送时所选模型会看到当前消息和同一会话内的相关已完成问答。需要隔离话题时请先新建会话。网关收到内容后的处理和保留由服务方决定。

「记笔记」「加待办」「查记录」及对应的 `/note`、`/todo`、`/find` 命令通过登录会话直接访问记录。明确的中文单项指令也可以直接执行。输入含糊、需要整理或未收到写入回执时，请先核对草稿或查找已有记录。让模型修改现有记录或完成独立待办时，本轮消息须明确写出对应编号。更方便的方式是在「查记录」中点开具体的待办，再点「标为完成」。计划内的步骤需回到行动计划处理。只有直接操作的轮次会从后续模型历史中排除，其他自由对话和工具结果仍可能发给模型。升级时先备份数据库，同时更新服务端与页面。启动过程新增 `assistant_captures` 表，已有记录无需迁移。

当前完成时间和截止时间均按北京时间判断。旧版由数据库生成的完成时间可能按数据库时区记录，升级不会猜测或改写历史时间。

访问 [本机登录页](http://127.0.0.1:8010/login)，用刚才设置的账号登录，打开「智能对话」。窄屏可从底部导航进入。首次可以用虚构的代号验证一次问答、刷新后追问，再尝试把一句话保存成笔记。按 Ctrl+C 停止服务。数据默认保存在 `data/assistant/`，备份、重置密码或更改目录时应指定同一个 `--data-dir`。请勿将身份信息或真实病历用于联调。

- 该入口只监听 `127.0.0.1`，使用独立 SQLite 数据库和进程内工具，禁止外部模型解析文档、模型追踪和本地向量模型预热。聊天仍会把消息、相关历史与工具结果发送至所选服务。天气、新闻等工具可能访问第三方，部分需要额外授权。
- 保存笔记、保存待办和勾选待办完成时，以模型回复下方的「系统回执」和对应列表为准。服务器仅在账号绑定的工具成功时记录回执，模型单纯回复“已经保存”不会生成回执。
- 发送失败或停止时，可以点「重新编辑」将原消息放回空输入框，再手动发送。系统保留已写入的提问，后续模型上下文只带完整问答和当前提问。停止无法撤销已执行的工具操作，重试前请先核对笔记、待办等记录。
- 对话适配器不跟随上游重定向，也不自动重试计费请求。一次对话可能包含多次工具调用与模型请求。密钥更换后需要重启进程。可按[对话回归说明](quality.md#真实网关的可选验证)分别检查测试上游和真实网关。

### Windows 加密保存网关密钥

在同一台电脑上重复联调时，可以选择把一个密钥保存在当前 Windows 账号里。此选项需要上文单独运行智能对话所用的 Python 环境。把示例地址替换成**包含 API 路径**的 HTTPS 地址，保存时按提示在终端隐藏输入。

```powershell
.\.venv-assistant\Scripts\python.exe scripts/windows_key.py save --endpoint https://gateway.example/v1
.\.venv-assistant\Scripts\python.exe scripts/windows_key.py check --endpoint https://gateway.example/v1
.\.venv-assistant\Scripts\python.exe scripts/assistant.py --endpoint https://gateway.example/v1 --model your-model --text-model your-text-model --stored-key
```

- `check` 在本机校验可读取性，不连接网关、不打印密钥。之后启动时只需最后一行。真实网关自检同样可以用 `--stored-key` 替换 `--ask-key`。
- 保存位置为 `%LOCALAPPDATA%\Aide\Credentials\<摘要>.dpapi`。使用 [Windows DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata) 的当前用户范围，文件名和保护上下文都包含 API 基址的区分信息。另一个域名、端口或 API 路径不能直接复用。省略末尾的斜线不影响读取。
- 这项设置不会写入项目、浏览器或数据库备份，也不与云端保管库同步。当前账号下运行的程序仍可能解密该凭据，服务启动后进程内也需要明文。共用机器、服务器和容器应使用独立服务身份和部署环境的密钥管理功能。
- 轮换时在网关创建新密钥，使用 `save --replace` 指定同一地址并输入新密钥，执行 `check`，重启服务并验证一次对话。在网关撤销原密钥。如果密钥曾粘贴到聊天、终端命令或日志中，请尽快轮换。数据库和备份仍需单独保护。

### 启动独立的扩展环境

在仓库根目录构建前端，然后进入 `backend/`。以下为 POSIX shell 例子，Windows 可用相应虚拟环境下的 `Scripts\python.exe`。为扩展环境指定全新的数据目录。

```bash
(cd ui && npm ci && npm run build)
mkdir -p data/extended
cd backend
python3.11 -m venv .venv-extended
. .venv-extended/bin/activate
python -m pip install --only-binary=:all: --require-hashes -r requirements-core.lock
python -m pip install -r requirements-medical-parser-ocr.txt
python -m pip check
export AIDE_STATIC_DIR="$PWD/../ui/dist"
export DB_TYPE=sqlite SQLITE_PATH="$PWD/../data/extended/aide.sqlite"
export NODE_ENV=development AIDE_PARSER_MODE=local AIDE_ENABLE_AGENTS=false
python accounts.py create alex
python -m uvicorn main:app --host 127.0.0.1 --port 8000 --workers 1 --no-access-log --no-proxy-headers
```

此例仅增加本地 OCR。如要继续扩展，请停止该进程，按需安装下列依赖，在**同一终端**设置相应变量后重新执行最后一行。使用受控的环境变量或本机私密配置，仓库中只保留[空白配置样例](../backend/env.example)。

- **外部解析**　安装 `python -m pip install -r requirements-provider.txt`。明确设置 `MEDICAL_PARSER_API_KEY`、`MEDICAL_PARSER_BASE_URL`、`MEDICAL_PARSER_MODEL` 和 `AIDE_PARSER_MODE=provider`。未单独设置的解析参数可能沿用通用模型配置。只接受 HTTPS 或回环 HTTP 地址，禁止在 URL 中携带凭据。自建客户端需读取已登录的 `/api/capabilities`，向用户展示 `parserTarget`，确认后随解析请求传入 `X-Aide-Parser-Consent`，值为当前 `revision`。版本标记用于检测配置变化，不能代替用户身份验证。
- **Agent**　安装 `python -m pip install -r requirements-assistant.txt`。明确设置 `OPENAI_API_KEY`、`OPENAI_API_BASE_URL`、`OPENAI_CHAT_MODEL` 和 `AIDE_ENABLE_AGENTS=true`。默认使用 `AIDE_MODEL_ADAPTER=openai`。`litellm` 为兼容适配器。安装后再运行 `python -m pip check`。不要给客户端注入服务端密钥。对话前检查页面显示的目标和工具权限。
- **MCP**　默认在进程内加载，不需要额外端口。若要验证独立传输，在同一环境另开终端，从 `backend/` 执行 `python mcp-serve/mcp_server.py`。应用进程设置 `AIDE_EXTERNAL_MCP=true` 和 `AIDE_MCP_SERVER_URL=http://127.0.0.1:8002/mcp`。该工具服务仅用于受控本机连接。不要把端口发布到公网。个人读写工具直接绑定服务端会话身份。
- **资料检索**　既有研究管线另需指定版本的资料和可选模型权重。启用聊天不会自动补齐或授权这些内容。资料可用性由[来源登记表](../medical-rag-data/registry/)和[准入检查](../backend/medical/data_registry.py)决定。

## 常见故障

| 现象 | 优先检查 |
| --- | --- |
| 登录后仍回到登录页 | 站点地址与 `AIDE_PUBLIC_ORIGIN` 要一致。生产 Cookie 只通过 HTTPS 使用。检查浏览器是否禁用了站点存储 |
| 同一时间多人登录出现 429 | 查看代理是否合并了来源。当前登录预算按应用看到的来源计算，等待重试窗口并在网关分配限额 |
| 旧资料或账号看不见 | 检查项目名、数据卷、`AIDE_DATA_DIR` 或 `SQLITE_PATH`。不要直接修改账号编号 |
| 缺少 OCR、聊天入口 | 查看 `/api/capabilities` 和实际启动的 Python 环境。默认启动器会关闭模型功能 |
| 资料没有出现在检索结果里 | 核对草稿是否已确认、日期和检索范围。超出快照范围的内容可在“我的记录”中查看 |
| 健康探针返回 503 | 先查卷的读写权限、可用空间和数据库完整性。先保留现场，再向新目录恢复 |
