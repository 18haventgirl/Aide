# Aide 前端

[项目入口](../README.md) · [部署](../docs/deployment.md) · [测试与评测](../docs/quality.md)

使用 Node.js 24.14+ 与 npm。以下命令在 `ui/` 目录执行。若只是体验产品，可直接打开 [Aide-demo.html](../demo/Aide-demo.html)，无需安装开发依赖。

```bash
npm ci
npm run dev
```

开发服务器默认从 `http://localhost:3000` 启动。访问 `/demo` 可使用虚构档案。访问 `/workspace` 需要运行后端并创建账号。可在仓库根目录另开终端运行 `python3.11 scripts/aide.py` 或 Windows 的 `.\start.bat`。如更改后端端口，请将开发服务器环境变量 `AIDE_API_BASE_URL` 设为相应回环地址，例如 `http://127.0.0.1:8010`。浏览器经同源的 `/api` 和 `/ws` 代理访问服务，开发服务器只用于本地调试。

| 命令 | 作用 |
| --- | --- |
| `npm run check` | 检查 TypeScript、脚本规范和前端回归测试 |
| `npm run eval:studio` | 对照 BM25 与混合检索，运行日期及数值断言 |
| `npm run build` | 类型检查并产生 `dist/`，包含 PDF.js 本地资源 |
| `npm run build:demo` | 从独立入口产生 `../output/Aide-demo.html` |
| `npm run test:demo` | 在离线浏览器中验证文件、检索、导出、导入及重置 |
| `npm run test:ws` | 只运行聊天连接、取消与重连等客户端回归 |

完整联调从根目录的 `python scripts/smoke.py --browser` 或 `python scripts/smoke_agents.py --browser` 启动。脚本负责临时账号、SQLite、端口与清理。浏览器需已安装 Playwright Chromium 或显式设置 `AIDE_BROWSER_CHANNEL=chrome`。构建、OCR 样例、演示快照和可复制命令请见[评测手册](../docs/quality.md)。

## 代码入口

- [`src/App.tsx`](src/App.tsx) 处理示例空间、登录恢复和个人空间路由。[`src/pages/Dashboard.tsx`](src/pages/Dashboard.tsx) 根据服务端能力按需加载解析、个人记录与聊天。
- [`src/studio/`](src/studio/) 管理可引用字段、趋势、两次就诊对比和清单。检索通过 [Worker](src/studio/search.worker.ts) 执行。Worker 无法启动时使用同一实现回退到主线程，并在“检索过程”中显示执行环境。
- [`src/standalone.tsx`](src/standalone.tsx) 是离线文件入口。[构建脚本](scripts/build-demo.mjs)检查依赖图、内联 Worker 和静态资源，并限制网页的网络能力。个人空间的 API 客户端与 PDF 解析依赖不能进入单文件演示。
- [`src/services/apiService.ts`](src/services/apiService.ts) 与 [`src/lib/websocket.ts`](src/lib/websocket.ts) 使用服务端会话。浏览器不把访问令牌写入 localStorage，页面的账号标识只用于检查共享 Cookie 是否已切换。
