import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import session from 'express-session';
import type { AddressInfo } from 'node:net';
import { SqliteSessionStore } from './sessionStore.js';
import { validateEncryptionKey } from './crypto.js';
import authRoutes from './routes/auth.js';
import llmRoutes from './routes/llm.js';
import chatRoutes from './routes/chats.js';

const app = express();
app.disable('x-powered-by');

const isProduction = process.env.NODE_ENV === 'production';

if (process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true') {
  app.set('trust proxy', 1);
}

const sessionSecret = process.env.SESSION_SECRET;
if (isProduction) {
  if (
    !sessionSecret?.trim() ||
    ['change-me-to-a-long-random-string', 'dev-only-insecure-secret'].includes(sessionSecret.trim())
  ) {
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
    credentials: true,
  })
);

app.use((_req: Request, res: Response, next: NextFunction) => {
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
    store: new SqliteSessionStore(),
    cookie: {
      httpOnly: true,
      secure: process.env.COOKIE_SECURE === 'true',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
  })
);

app.use('/api/v1/auths', express.json({ limit: '100kb' }), authRoutes);
app.use('/api/v1/llm', express.json({ limit: '25mb' }), llmRoutes);
app.use('/api/v1/chats', express.json({ limit: '25mb' }), chatRoutes);

app.get('/api/v1/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

interface HttpErrorLike {
  type?: string;
  status?: number;
}

app.use((err: HttpErrorLike, _req: Request, res: Response, next: NextFunction) => {
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    res.status(413).json({ message: '请求体过大，请减少附件或分批导入' });
    return;
  }
  next(err);
});

const rawPort = process.env.PORT?.trim();
const parsedPort = rawPort ? Number(rawPort) : 3000;
const port = Number.isFinite(parsedPort) && parsedPort >= 0 ? parsedPort : 3000;
export const server = app.listen(port, () => {
  const addr = server.address() as AddressInfo | null;
  console.log(`multi-model-chat server listening on http://localhost:${addr?.port ?? port}`);
});
export { app };
