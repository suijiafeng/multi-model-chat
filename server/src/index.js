import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import session from 'express-session';
import { SqliteSessionStore } from './sessionStore.js';
import { validateEncryptionKey } from './crypto.js';
import authRoutes from './routes/auth.js';
import llmRoutes from './routes/llm.js';
import chatRoutes from './routes/chats.js';

const app = express();
app.disable('x-powered-by');

const isProduction = process.env.NODE_ENV === 'production';

// 只信任紧邻的一层反向代理（docker compose 里的 nginx 会写 X-Forwarded-For）。
// 不默认开启：服务直接暴露时，客户端可以伪造该头，把登录限流拆成无数个桶绕过去。
if (process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true') {
  app.set('trust proxy', 1);
}

// Session 签名密钥：绝不能在生产环境用代码里写死的兜底值，否则任何人都能用公开的
// 密钥伪造会话 cookie 冒充其它用户（且会话已持久化到 SQLite，伪造后重启依旧有效）。
// 生产环境未配置直接启动失败；开发环境允许临时密钥但打印告警。
const sessionSecret = process.env.SESSION_SECRET;
if (isProduction) {
  if (!sessionSecret?.trim() || ['change-me-to-a-long-random-string', 'dev-only-insecure-secret'].includes(sessionSecret.trim())) {
    throw new Error('生产环境必须配置随机的 SESSION_SECRET，不能使用公开示例值');
  }
  validateEncryptionKey();
}
if (!sessionSecret) {
  console.warn('[warn] 未设置 SESSION_SECRET，使用临时开发密钥——仅限本地开发，切勿用于生产');
}

const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((o) => o.trim());

app.use(
  cors({
    origin: allowedOrigins,
    credentials: true, // 允许携带 session cookie，前端 axios/fetch 需配套开启 withCredentials
  })
);

// 基础安全响应头（API 服务不渲染页面，给出保守默认值即可；
// 页面侧的 CSP 由 nginx 配置负责）
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  next();
});

app.use(
  session({
    secret: sessionSecret || 'dev-only-insecure-secret',
    resave: false,
    saveUninitialized: false,
    // 会话落到 SQLite（复用同一份 better-sqlite3 连接），服务重启后登录态不丢失，
    // 替代默认 MemoryStore。单机场景足够；多实例部署可再换 Redis 等共享 store。
    store: new SqliteSessionStore(),
    cookie: {
      httpOnly: true, // JS 读不到，防 XSS 窃取会话
      secure: process.env.COOKIE_SECURE === 'true',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 天
    },
  })
);

// 路由形状贴合前端 WEBUI_API_BASE_URL = `${WEBUI_BASE_URL}/api/v1`
app.use('/api/v1/auths', express.json({ limit: '100kb' }), authRoutes);
app.use('/api/v1/llm', express.json({ limit: '25mb' }), llmRoutes);
app.use('/api/v1/chats', express.json({ limit: '25mb' }), chatRoutes);

app.get('/api/v1/health', (req, res) => res.json({ ok: true }));

app.use((err, _req, res, next) => {
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    return res.status(413).json({ message: '请求体过大，请减少附件或分批导入' });
  }
  next(err);
});

const port = process.env.PORT || 3000;
// 导出 server/app：集成测试用 PORT=0 起随机端口（server.address().port 取实际端口），
// 测试结束 server.close() 干净退出
export const server = app.listen(port, () => {
  console.log(`multi-model-chat server listening on http://localhost:${server.address().port}`);
});
export { app };
