# Aide 3.0 本地运行包

解压后可在本机保存长期记忆、排计划、管理待办、交付笔记和整理健康档案。已附编译好的网页，运行时无需 Node.js、显卡或模型密钥。此包默认不连接模型，智能对话与 AI 起草需使用下方源码版部署说明。健康档案仅用于记录核对，不能用于诊断、处方或急救。

## 第一次运行

1. 安装 Python 3.11，完整解压到自己有写入权限的目录。首次运行要联网安装校验过哈希值的 Python 依赖，之后可以离线使用。
2. 在解压目录打开终端。Windows 运行 `.\start.bat`，macOS 或 Linux 运行 `python3.11 scripts/aide.py`。
3. 在浏览器打开 [个人助理演示](http://127.0.0.1:8000/try) 或 [健康档案演示](http://127.0.0.1:8000/demo)。示例使用虚构数据，刷新会重置。按 Ctrl+C 停止服务。
4. 需要保存记录时，在同一目录另开终端，执行下方账号命令。密码至少 12 位，输入时不回显。前往 [个人空间](http://127.0.0.1:8000/login) 登录。

| 操作 | Windows | macOS / Linux |
|---|---|---|
| 创建账号 | `.\start.bat create alex` | `python3.11 scripts/aide.py create alex` |
| 重设密码并退出所有设备 | `.\start.bat reset alex` | `python3.11 scripts/aide.py reset alex` |
| 换端口 | `.\start.bat --port 8010` | `python3.11 scripts/aide.py --port 8010` |
| 检查运行状态 | `.\start.bat status` | `python3.11 scripts/aide.py status` |
| 备份到新文件 | `.\start.bat backup saved.sqlite` | `python3.11 scripts/aide.py backup saved.sqlite` |

## 试一遍自己的计划

1. 在「今天」写下“工作日晚上七点半有 40 分钟”，选择「记下来」，核对内容，按「习惯」保存。
2. 去「长期记忆」使用该时段，输入“先写提纲，然后准备演示，最后排练”。选择快速拆分，改好每一步后预览。
3. 确认后会生成真实待办。任选一步手写一段笔记，核对并保存，然后到「我的记录」检查结果。
4. 在计划详情中可以下载未开始步骤的 `.ics` 文件。默认隐藏步骤名称，提醒需要手动勾选并导入自己的日历，改期后不会自动同步。
5. 重新登录后查看「今天」的建议。应用只处理自己的日程，时间采用北京时间，不会在关闭应用后发送通知。

## 数据与边界

- 本地启动器只监听 `127.0.0.1`，使用 `data/aide.sqlite`。如需指定存储目录，每次操作均传入相同的 `--data-dir` 或设置 `AIDE_DATA_DIR`。
- 支持粘贴文本、TXT、DOCX 和可复制文字的 PDF。请保留“主诉”“过敏史”等字段标题。导入文档会保存提取的原文和草稿，确认后才会加入档案。
- 请先用虚构内容体验。数据库、备份和导出的复诊清单均为明文，请放在有访问控制的加密存储上。不要发送用过的整个解压目录，也不要把私人数据上传到代码仓库。
- 备份不含可继续使用的登录会话。升级前先备份，在新目录解压运行包，通过 `--data-dir` 指向旧数据目录。切勿让两个进程同时使用同一数据库。
- 切换电脑或移动解压位置时请在新目录重新安装，保留数据，不要搬运 `.venv-core`。该目录是与本机路径关联的 Python 环境。
- 需要 OCR、可选模型、容器部署或恢复演练，请看[项目与部署手册](https://github.com/18haventgirl/Aide/blob/feature/aide-personal-agent/docs/deployment.md)。本地运行包不加载开发环境里的模型配置。

## 恢复到新目录

以下示例假设当前目录里已有本程序生成的可信备份 `saved.sqlite`，并且已完成首次安装。恢复只创建新文件。请先确认 `restored-data` 是新目录，且所在磁盘支持硬链接。Windows 的 PowerShell 命令如下。

```powershell
.\.venv-core\Scripts\python.exe backend\backup.py verify saved.sqlite
New-Item -ItemType Directory -Path restored-data
.\.venv-core\Scripts\python.exe backend\backup.py restore saved.sqlite restored-data\aide.sqlite
.\start.bat serve --data-dir restored-data --port 8011
```

macOS 或 Linux 可执行以下命令。

```bash
.venv-core/bin/python backend/backup.py verify saved.sqlite
mkdir restored-data
.venv-core/bin/python backend/backup.py restore saved.sqlite restored-data/aide.sqlite
python3.11 scripts/aide.py serve --data-dir restored-data --port 8011
```

打开 [恢复后的个人空间](http://127.0.0.1:8011/login)，用备份时的账号重新登录，检查最近的计划、记忆、笔记及原文定位。恢复也会还原当时的密码哈希，视情况重设密码。核对完成后再切换数据目录，保留原始数据和备份。
