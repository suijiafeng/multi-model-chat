# 部署与开发

## Docker 部署

需要 Docker 和 Compose v2。首次启动时生成独立的会话签名密钥和 API Key 加密密钥：

```bash
bash scripts/init-docker-env.sh
docker compose up -d --build --wait
curl -fsS http://localhost:8080/api/v1/health
```

初始化不会覆盖已有 `.env`。如果手动从 [.env.example](../.env.example) 配置，请为两项密钥分别执行一次 `openssl rand -hex 32`。启动失败用 `docker compose ps` 和 `docker compose logs --tail=80 server web` 排查，不要把 `.env` 发给别人。

默认浏览器地址是 <http://localhost:8080>，仅监听宿主机回环地址。升级已有部署时，如果旧实例直接暴露了 8080，新的默认会收紧为只监听本机。需要开放远程访问，建议在宿主机用 HTTPS 代理转发到 `127.0.0.1:8080`；不必再公开 Compose 端口。

### 使用 HTTPS

- 配好宿主机反向代理和证书，保留原始域名，关闭流式 API 的响应缓冲，并给长回复留足响应超时。
- `.env` 设置 `PUBLIC_SCHEME=https`、`COOKIE_SECURE=true` 和 `CORS_ORIGIN=https://你的域名`，然后重新执行 `docker compose up -d --build --wait`。浏览器只从 HTTPS 入口访问。反向代理在别的机器或容器上时，需为它单独配置到应用的可信网络，不要把后端 `3000` 端口直接发布到公网。
- 项目当前适合单实例、受信任的小团队，不建议直接开放公网注册。多加一层代理后，默认限流可能按代理 IP 共享；不要为了绕过共享限流而盲目增加信任代理层数。
- 模型上游默认走公网 HTTPS。容器内的 `localhost` 是容器自己，不是宿主机。不要为了接本地模型就在多人实例关闭地址限制。

## 前后端分服务器部署（前端反代 `/api/`）

如果你希望前端静态页面与 Node 后端分别跑在两台服务器（例如服务器 A 对外提供 `https://chat.example.com`，服务器 B 专跑后端与 SQLite），推荐由服务器 A 的 Nginx 把 `/api/` 反向代理到服务器 B。对浏览器来说前后端完全同源，无 CORS 和跨站 Cookie 兼容问题。

### 1. 服务器 B（后端）

确保服务器 B 的 `3000` 端口**只对服务器 A 放行**（通过内网 / VPC / WireGuard / 防火墙白名单，不要直接暴露公网）。

在服务器 B 根目录创建 `.env`（可先运行 `bash scripts/init-docker-env.sh` 生成随机密钥），并调整关键项：

```env
NODE_ENV=production
PORT=3000
# 裸机部署可绑定内网网卡 IP（Docker 部署留空，由 docker run -p 绑定内网 IP）
HOST=10.0.1.20
# 填写服务器 A 对外访问域名，用于兜底校验 Origin
CORS_ORIGIN=https://chat.example.com
# 服务器 A 对外为 HTTPS 时设为 true
COOKIE_SECURE=true
# 前端 Nginx -> Express 为 1 跳；如果服务器 B 前还有一层反代则设为 2
TRUST_PROXY=1
```

启动后端（二选一）：

```bash
# 方式 A：Docker 单独构建并启动后端（注意构建上下文必须是仓库根目录以包含 shared/）
docker build -f server/Dockerfile -t loftroom-server .
docker run -d --name loftroom-server --restart unless-stopped \
  --env-file .env \
  -p 10.0.1.20:3000:3000 \
  -v loftroom-data:/app/data \
  loftroom-server

# 方式 B：直接用 Node.js 启动（需同时保留 server/ 与 shared/ 目录）
npm ci --prefix server
npm --prefix server run build
node server/dist/server/src/index.js
```

### 2. 服务器 A（前端 + Nginx 反代）

前端构建保持同源配置（`VITE_USE_LOCAL_DATA=false`，`VITE_WEBUI_BASE_URL=` 留空）。

**方式 A：Docker 单独运行前端容器**（复用仓库内置的 [nginx.fullstack.conf](../nginx.fullstack.conf)）：

```bash
docker build -t loftroom-web .
docker run -d --name loftroom-web --restart unless-stopped \
  -p 127.0.0.1:8080:80 \
  -v "$(pwd)/nginx.fullstack.conf:/etc/nginx/templates/default.conf.template:ro" \
  -e PUBLIC_SCHEME=https \
  -e API_UPSTREAM=http://10.0.1.20:3000 \
  -e NGINX_ENVSUBST_FILTER='^(PUBLIC_SCHEME|API_UPSTREAM)$' \
  loftroom-web
```

> `API_UPSTREAM` 切勿带末尾斜杠，否则 Nginx 会剥离 `/api/` 前缀导致接口 404；若服务器 A 宿主机前面再挂一层 HTTPS 反代（如 Nginx/Caddy），将它转发到 `127.0.0.1:8080` 并关闭 `/api/` 的流式缓冲即可。

**方式 B：直接部署到宿主机 Nginx**（`npm ci && npm run build` 后把 `dist/` 放到 `/var/www/loftroom`）：

```nginx
server {
    listen 443 ssl http2;
    server_name chat.example.com;
    # ssl_certificate / ssl_certificate_key 按你的证书路径配置

    client_max_body_size 30m;

    location /api/ {
        # 注意不要带末尾斜杠，保留 /api/ 前缀
        proxy_pass http://10.0.1.20:3000;
        proxy_http_version 1.1;
        proxy_ssl_server_name on;
        # 若上游是服务器 B 的独立 HTTPS 虚拟主机，改为 proxy_set_header Host $proxy_host;（并确保服务器 B 的 CORS_ORIGIN=https://chat.example.com）
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        # 必须关闭缓冲以支持模型 SSE 流式输出
        proxy_buffering off;
        proxy_cache off;
        proxy_connect_timeout 10s;
        proxy_send_timeout 300s;
        proxy_read_timeout 300s;
    }

    location / {
        root /var/www/loftroom;
        index index.html;
        try_files $uri $uri/ /index.html;
    }
}
```

### 3. 联调验收

```bash
# 从服务器 A 或公网检查健康接口（应返回 {"ok":true}）
curl -fsS https://chat.example.com/api/v1/health
```

在浏览器打开站点完成注册/登录并发送一条流式消息，确认：刷新页面不会掉登录（`COOKIE_SECURE` 与 `X-Forwarded-Proto` 匹配），且回复是逐字流式输出而非等结束后整段弹出（`proxy_buffering off` 生效）。

## 纯静态部署（无后端模式）

适合个人单机或纯静态站点托管（Nginx / Cloudflare Pages / Vercel / 单容器 Docker），不需要部署 Express 与 SQLite 后端。

### 构建与运行

```bash
# 1. 本地构建静态产物到 dist/
VITE_USE_LOCAL_DATA=true npm run build

# 2. 或直接构建纯静态 Nginx 镜像（注意必须传 build-arg，Dockerfile 默认为服务端模式）
docker build --build-arg VITE_USE_LOCAL_DATA=true -t loftroom-static .
docker run -p 8080:80 loftroom-static
```

### 行为与边界

- **免登录直进**：开启 `VITE_USE_LOCAL_DATA=true` 后，访问站点直接进入 `/#/new` 本地工作区（访问 `/#/login` 会自动重定向），不发起任何 `/api/v1/*` 请求，界面自动隐藏「退出登录」和「修改密码」。
- **本地加密与直连**：会话存于浏览器 IndexedDB，API Key 存于 `localStorage`，两者均以 WebCrypto `AES-256-GCM` 加密；模型请求由浏览器直接发往上游接口（需上游允许浏览器 CORS；Anthropic 自动携带直连请求头；本机 Ollama 需配置 `OLLAMA_ORIGINS`）。
- **安全上下文要求**：`crypto.subtle` 仅在 `HTTPS` 或 `localhost` / `127.0.0.1` 下可用；切勿用明文 `http://局域网IP` 部署静态模式。

## 数据、备份与升级

| 场景 | 数据在哪 | 备份方式 |
| --- | --- | --- |
| 服务端自托管模式（`VITE_USE_LOCAL_DATA=false`） | 服务端 SQLite，Docker 命名卷 `server-data` | JSON 可搬会话；完整实例备份请保存整个数据目录和配套的 `.env` |
| 纯静态部署模式（`VITE_USE_LOCAL_DATA=true`） | 当前浏览器 IndexedDB + `localStorage`（AES-256-GCM 加密） | 清理浏览器数据或换设备前，在「个人设置」导出 JSON 备份；不跨设备自动同步 |

会话 JSON 不代替整站备份：它不包含账号、登录会话或服务端模型密钥。应用已移除旧本地账号的一键迁移入口；若仍有历史本地数据，请在原站点导出备份后再按需导入。

### 备份完整实例

在仓库根目录执行。会短暂停机；不要仅从运行中的 WAL 数据库复制一个 `app.sqlite` 文件。

```bash
backup="./backups/$(date +%Y%m%d-%H%M%S)"
(umask 077; mkdir -p "$backup/data")
docker compose stop web server
docker compose cp server:/app/data/. "$backup/data/"
cp .env "$backup/.env"
chmod 600 "$backup/.env"
docker compose up -d --wait
```

确认备份目录包含 SQLite 文件后，将它存到限制访问的独立位置。SQLite 含聊天和账户数据；`.env` 里还包含能解密服务商密钥的密钥。如果复制失败，检查错误并用最后一条命令恢复服务，重新尝试备份。

### 恢复演练

优先恢复到**不同目录、不同 Compose 项目名、不同端口**的空实例，使用与备份匹配的代码版本。不要对生产项目运行以下恢复步骤。

1. 将备份的 `.env` 复制到恢复目录的仓库根目录。保留原密钥，修改 `WEB_PORT`（如 8081）；只在本机 HTTP 演练时设置 `PUBLIC_SCHEME=http`、`COOKIE_SECURE=false`。
2. 把 `backup` 设置为上一步备份目录的绝对路径，从恢复仓库根目录执行：

```bash
docker compose -p multi-model-chat-restore create --build server
docker compose -p multi-model-chat-restore cp "$backup/data/." server:/app/data/
docker compose -p multi-model-chat-restore up -d --build --wait
```

3. 登录确认账号与会话正常，打开带附件的历史消息。需要验证模型密钥时，可用自己的模型配置执行一次测试。不需要保留演练实例时，可用 `docker compose -p multi-model-chat-restore down` 停机。

升级前先备份并记录代码版本；更新到指定提交后运行 `docker compose up -d --build --wait`（服务端构建上下文已调整为仓库根目录以打包 `shared/`，`server-data` 数据卷仍挂载在 `/app/data`）。旧版 `llm_configs` 表数据会在启动时自动幂等迁入 `llm_profiles`，`/api/v1/llm/config` 接口已下线。如果版本涉及数据库结构变化，回滚需要对应版本的代码和升级前备份。一律不要用 `down -v` 做常规停机。

## 本地开发

使用 Node.js 22；仓库提供 `.nvmrc`。安装 SQLite 绑定失败时，装 Python 3 与本机 C/C++ 编译工具后重跑依赖安装；切换 Node 版本或平台后也要重装服务端依赖。

```bash
npm ci
npm ci --prefix server
bash scripts/init-docker-env.sh
```

所有环境变量统一放在仓库根目录 `.env`（如需按环境覆盖，可在根目录加 `.env.local` / `.env.development` / `.env.production`，优先级高于 `.env`；Vite 只会把 `VITE_` 前缀注入前端，后端密钥不会暴露给浏览器）。上述初始化脚本会自动基于 `.env.example` 生成包含独立随机 `SESSION_SECRET` 与 `ENCRYPTION_KEY` 的根目录 `.env`；未配置有效 `ENCRYPTION_KEY` 时保存模型 API Key 会报错。默认前端在 <http://localhost:5173>（已配置 `/api` 代理转发至后端），后端在 <http://localhost:3000>（请勿将 `vite.config.ts` 改为 `3000` 端口以免与后端冲突）。

```bash
# 全栈服务端模式（默认，同时启动前端 5173 + 后端 3000）
npm run dev:all

# 纯静态模式本地调试（无需启动后端）
VITE_USE_LOCAL_DATA=true npm run dev
```



### 内部部署账号管理

关闭公开注册后（`.env` 设置 `ALLOW_SIGNUP=false`），登录页会自动隐藏注册入口，并通过以下命令由管理员直接创建账号：

```bash
docker compose exec -e USER_PASSWORD='strong-password-123' server \
  node dist/server/src/scripts/createUser.js --email alice@company.local --name Alice
```

## 当前边界

- 这是单实例方案，登录和模型限流不在多实例之间共享。
- JSON 导入一次请求最多 25 MB（包含附件）；仍兼容导入早期版本导出的同构 JSON 备份（旧文件名不影响）。大实例迁移优先恢复 SQLite 数据卷。Markdown 不可导回。
