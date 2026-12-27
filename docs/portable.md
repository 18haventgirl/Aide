# Aide 2.0 本地运行包

这是单机版个人健康档案，附带编译好的网页。无需 Node.js、显卡或模型密钥。仅供个人整理、回顾和核对已有记录，不能用于诊断、处方或急救。

## 第一次运行

1. 安装 Python 3.11，完整解压到自己有写入权限的目录。首次运行要联网安装校验过哈希值的 Python 依赖，之后可以离线使用。
2. 在解压目录打开终端。Windows 运行 `.\start.bat`，macOS 或 Linux 运行 `python3.11 scripts/aide.py`。
3. 在浏览器打开 [本地示例](http://127.0.0.1:8000/demo)。示例使用虚构数据，刷新会重置。按 Ctrl+C 停止服务。
4. 需要保存记录时，在同一目录另开终端，执行下方账号命令。密码至少 12 位，输入时不回显。前往 [个人空间](http://127.0.0.1:8000/login) 登录。

| 操作 | Windows | macOS / Linux |
|---|---|---|
| 创建账号 | `.\start.bat create alex` | `python3.11 scripts/aide.py create alex` |
| 重设密码并退出所有设备 | `.\start.bat reset alex` | `python3.11 scripts/aide.py reset alex` |
| 换端口 | `.\start.bat --port 8010` | `python3.11 scripts/aide.py --port 8010` |
| 检查运行状态 | `.\start.bat status` | `python3.11 scripts/aide.py status` |
| 备份到新文件 | `.\start.bat backup saved.sqlite` | `python3.11 scripts/aide.py backup saved.sqlite` |

## 数据与边界

- 本地启动器只监听 `127.0.0.1`，使用 `data/aide.sqlite`。如需指定存储目录，每次操作均传入相同的 `--data-dir` 或设置 `AIDE_DATA_DIR`。
- 支持粘贴文本、TXT、DOCX 和可复制文字的 PDF。请保留“主诉”“过敏史”等字段标题。导入文档会保存提取的原文和草稿，确认后才会加入档案。
- 请先用虚构内容体验。数据库、备份和导出的复诊清单均为明文，请放在有访问控制的加密存储上。不要发送用过的整个解压目录，也不要把私人数据上传到代码仓库。
- 备份不含可继续使用的登录会话。升级前先备份，在新目录解压运行包，通过 `--data-dir` 指向旧数据目录。切勿让两个进程同时使用同一数据库。
- 切换电脑或移动解压位置时请在新目录重新安装，保留数据，不要搬运 `.venv-core`。该目录是与本机路径关联的 Python 环境。
- 需要 OCR、可选模型、容器部署或恢复演练，请看[项目与部署手册](https://github.com/18haventgirl/Aide/tree/feature/aide-evidence-studio)。本地运行包不加载开发环境里的模型配置。
