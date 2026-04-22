# Loftroom

**Multi-Model Chat** — 面向个人与小团队的多模型 AI 聊天空间，支持**全栈服务端自托管**与**纯前端静态部署**两种运行模式。

- **两种部署模式**：
  - **服务端模式（默认，`VITE_USE_LOCAL_DATA=false`）**：Docker Compose 一键部署，邮箱密码登录（支持 `ALLOW_SIGNUP=false` 关闭公开注册 + `create-user` CLI 管理账号），会话与 AES-256-GCM 加密密钥存于服务端 SQLite，同一账号可在多设备同步。
  - **纯静态模式（`VITE_USE_LOCAL_DATA=true`）**：无需后端服务，打开即进入本地工作区，会话与 API Key 经 WebCrypto AES-256-GCM 加密保存在浏览器本地，直接从浏览器请求支持 CORS 的模型接口。
- **多厂商对话与轻量生图**：支持 OpenAI 兼容接口（OpenAI、Gemini、DeepSeek、通义千问、智谱 GLM、Moonshot、xAI、OpenRouter、SiliconFlow、Groq）、Anthropic 原生协议和 Ollama，统一异构错误分类、非对话模型过滤、密钥脱敏与中断续写；内置轻量级生图自动路由（`/images/generations` 与多模态原生出图）。
- **桌面与移动端体验**：流式回复、思考过程折叠、全文搜索、模型快速筛选、宽代码块 / 自动换行可复制文本框 / 可复制 Markdown 表格 / Mermaid / KaTeX / Artifact 预览，以及 Markdown 导出与 JSON 会话备份。

![Loftroom 桌面暖纸聊天界面](docs/screenshots/highlight-code.webp)

![右侧可拖拽分屏预览面板（HTML / SVG / Mermaid）](docs/screenshots/highlight-artifacts.webp)

## 快速开始

### 方式一：服务端模式（Docker Compose，推荐）

需要 Docker、Compose v2、Bash 和 OpenSSL。克隆仓库后执行：

```bash
bash scripts/init-docker-env.sh
docker compose up -d --build --wait
```

1. 打开 <http://localhost:8080>，直接使用邮箱和密码登录（开放注册时也可在登录页注册账号）。
2. 公司内部部署若设置 `ALLOW_SIGNUP=false`，可在启动后通过以下命令创建账号：

```bash
docker compose exec -e USER_PASSWORD='your-strong-password' server \
  node dist/server/src/scripts/createUser.js --email alice@company.com --name "Alice"
```

3. 登录后在「模型与 API 配置」中填写服务商地址、模型名和 API Key（也可在 `.env` 配置实例级 `DEFAULT_LLM_*` 共享默认模型）。
4. 数据目录保存在 Docker 的 `server-data` 命名卷。请保留 `.env` 中的加密密钥；不要用 `docker compose down -v` 做常规停机。

默认端口只绑定本机。需要在手机或另一台设备访问时，使用 HTTPS。

### 方式二：纯静态模式（无后端）

只需要静态托管（如 Nginx、Cloudflare Pages、Vercel 或单容器 Docker）时，构建阶段开启 `VITE_USE_LOCAL_DATA=true` 即可：

```bash
VITE_USE_LOCAL_DATA=true npm run build
# 或构建纯静态 Docker 镜像：
docker build --build-arg VITE_USE_LOCAL_DATA=true -t loftroom-static .
docker run -p 8080:80 loftroom-static
```

打开站点后无需登录，在左下角「模型与 API 配置」中添加模型即可使用。浏览器本地加密依赖 `crypto.subtle`，生产访问需使用 HTTPS（本机 `localhost` 除外）。详见[部署、升级与备份恢复](docs/setup.md)。

## 本地开发

使用 Node.js 22。完整开发环境配置见[部署与开发](docs/setup.md)。

| 目录 | 用途 |
| --- | --- |
| `src/components` | React 聊天界面与拆分后的子目录（`ui` 原生 Dialog/Popover 原语、`settings`、`message`、`sidebar`、`chat`、`markdown`） |
| `src/hooks` | 对话状态机与复用 Hook（`useChat`、`chatReducer`、`useSessionHistory`、`useAvailableModels`、`useDismissable`、`useCopyFeedback`） |
| `src/apis/providers` | 服务端代理与浏览器直连模型适配（OpenAI 兼容 / Anthropic 原生 / 流式 `<think>` 解析） |
| `src/store` | 浏览器会话、用户状态（`useSyncExternalStore`）、本地加密 IndexedDB 与模型配置 |
| `src/utils` | 附件、加密（`keyVault`）、备份/导出（`download`）、多厂商错误分类脱敏、IME 与 Top Layer 兼容工具 |
| `shared` | 前后端共用的零依赖 TypeScript LLM 协议与方言适配层（`llmProtocol.ts`） |
| `server/src` | Express + SQLite（Repository 分层 `db/`）、中间件（`asyncHandler`、`rateLimit`、`sameOrigin`）与流式代理（`llm.ts` / `llmStream.ts` / `llmUpstream.ts`） |

[MIT 许可证](LICENSE)
