# Loftroom

**Multi-Model Chat** — 给个人和小团队的轻量自托管多模型 AI 聊天空间。用 Docker Compose 跑在自己的机器上，自己配置模型 API；登录自托管账号后，会话保存在该实例的 SQLite 中，同一账号可以在其他设备继续聊。

- **先试再配置**：免登录模式可用本地预设回复，无需 API Key；访客历史仅保存在当前浏览器。
- **接自己的模型**：支持 OpenAI 兼容接口、Anthropic 原生协议和 Ollama。自托管账号默认由服务端代理模型请求。
- **日常可用**：流式回复、会话搜索、Markdown 与代码高亮、附件、Markdown 导出和 JSON 会话备份。

![桌面聊天界面，显示代码块和复制按钮](docs/screenshots/highlight-code.webp)

## Docker 快速开始

需要 Docker、Compose v2、Bash 和 OpenSSL。克隆仓库后执行：

```bash
bash scripts/init-docker-env.sh
docker compose up -d --build --wait
```

1. 打开 <http://localhost:8080>，可先选择「免登录体验」。
2. 需要使用真实模型和跨设备历史时，注册自托管账号，在设置中填写模型服务地址、模型名和 API Key。
3. 数据目录保存在 Docker 的 `server-data` 命名卷。请保留 `.env` 中的加密密钥；不要用 `docker compose down -v` 做常规停机。

默认端口只绑定本机。需要在手机或另一台设备访问时，使用 HTTPS。见[部署、升级与备份恢复](docs/setup.md)。

## 本地开发

使用 Node.js 22。完整开发环境配置见[部署与开发](docs/setup.md)。

| 目录 | 用途 |
| --- | --- |
| `src/components` | React 聊天界面与拆分后的子目录（`ui` 原生 Dialog/Popover 原语、`settings`、`message`、`sidebar`、`chat`、`markdown`） |
| `src/hooks` | 对话状态机与复用 Hook（`useChat`、`chatReducer`、`useSessionHistory`、`useAvailableModels`、`useDismissable`、`useCopyFeedback`） |
| `src/apis/providers` | 演示模式、浏览器直连与服务端代理适配 |
| `src/store` | 浏览器会话、用户状态（`useSyncExternalStore`）、本地加密 IndexedDB 与模型配置 |
| `src/utils` | 附件、加密（`keyVault`）、备份/导出（`download`）、错误分类、IME 与 Top Layer 兼容工具 |
| `shared` | 前后端共用的零依赖 TypeScript LLM 协议与方言适配层（`llmProtocol.ts`） |
| `server/src` | Express + SQLite（Repository 分层 `db/`）、中间件（`asyncHandler`、`rateLimit`）与流式代理（`llm.ts` / `llmStream.ts` / `llmUpstream.ts`） |

[MIT 许可证](LICENSE)
