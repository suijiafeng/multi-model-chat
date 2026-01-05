// 登录注册路由。
// 响应体形状特意贴合前端 src/apis/auths.js 里 saveSession() 的预期字段
// （id / name / email / profile_image_url），这样前端 USE_LOCAL_DATA=false 时
// 已有的调用代码不需要改动，只需把 VITE_WEBUI_BASE_URL 指向这个服务即可。

import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { findUserByEmail, findUserById, insertUser } from '../db.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

const envInt = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};

// 登录/注册没有会话，按来源 IP 做固定窗口限流，挡住在线爆破和批量开户。
// 与模型代理共用同一套内存计数：单机够用；多实例各自计数，要全局生效需换成共享存储。
// 直连时 req.ip 是对端地址。跑在反向代理后面时必须设 TRUST_PROXY=1，
// 否则所有用户挤在代理 IP 上，一个人打满就把所有人锁在外面。
const signinLimiter = createRateLimiter({
  windowMs: envInt('AUTH_SIGNIN_WINDOW_MS', 15 * 60 * 1000),
  max: envInt('AUTH_SIGNIN_MAX', 10),
  keyFn: (req) => req.ip,
  message: '登录尝试过于频繁',
});

const signupLimiter = createRateLimiter({
  windowMs: envInt('AUTH_SIGNUP_WINDOW_MS', 60 * 60 * 1000),
  max: envInt('AUTH_SIGNUP_MAX', 5),
  keyFn: (req) => req.ip,
  message: '注册尝试过于频繁',
});

const toPublicUser = (user) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  profile_image_url: user.profile_image_url || '',
});

// 登录/注册成功后建立会话：先 regenerate 更换会话 ID 再写入 userId，
// 防会话固定攻击——认证前的匿名会话 ID 不应在认证后继续有效。
const establishSession = (req, res, user) => {
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ message: '会话创建失败，请重试' });
    req.session.userId = user.id;
    res.json(toPublicUser(user));
  });
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.post('/signup', signupLimiter, async (req, res) => {
  const { name, email, password, profile_image_url = '' } = req.body || {};

  if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ message: '用户名不能为空' });
  if (name.trim().length > 100) return res.status(400).json({ message: '用户名长度不能超过 100 个字符' });
  if (typeof email !== 'string' || !email.trim()) return res.status(400).json({ message: '邮箱不能为空' });
  if (email.trim().length > 254 || !EMAIL_RE.test(email.trim())) {
    return res.status(400).json({ message: '邮箱格式不正确' });
  }
  if (typeof password !== 'string' || password.length < 6) {
    return res.status(400).json({ message: '密码长度至少 6 位' });
  }
  if (password.length > 128) return res.status(400).json({ message: '密码长度不能超过 128 位' });

  const normalizedEmail = email.toLowerCase().trim();
  if (findUserByEmail(normalizedEmail)) {
    return res.status(409).json({ message: '该邮箱已被注册' });
  }

  const safeAvatar =
    typeof profile_image_url === 'string' && /^https?:\/\//i.test(profile_image_url.trim())
      ? profile_image_url.trim().slice(0, 512)
      : '';

  const passwordHash = await bcrypt.hash(password, 10);
  const user = insertUser({
    id: crypto.randomUUID(),
    name: name.trim(),
    email: normalizedEmail,
    password_hash: passwordHash,
    profile_image_url: safeAvatar,
    created_at: new Date().toISOString(),
  });

  establishSession(req, res, user);
});

router.post('/signin', signinLimiter, async (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== 'string' || !email.trim()) return res.status(400).json({ message: '邮箱不能为空' });
  if (typeof password !== 'string' || !password) return res.status(400).json({ message: '密码不能为空' });
  if (email.length > 254 || password.length > 128) {
    return res.status(401).json({ message: '邮箱或密码不正确' });
  }

  // 统一模糊报错，避免账号枚举：区分"账号不存在/密码错误"会让攻击者
  // 能批量验证哪些邮箱注册过。注意用户不存在时也要跑一次 bcrypt 比对，
  // 否则两种失败的响应耗时差异仍可被计时攻击利用来区分。
  const INVALID_CREDENTIALS = { message: '邮箱或密码不正确' };
  const DUMMY_HASH = '$2b$10$C6UzMDM.H6dfI/f/IKcEeO7kC0iRfYIqyaJZ5ZP1r0Xj6C0kANAAm';
  const user = findUserByEmail(email);
  const matches = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !matches) return res.status(401).json(INVALID_CREDENTIALS);

  establishSession(req, res, user);
});

router.post('/signout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.json({ ok: true });
  });
});

router.get('/me', requireAuth, (req, res) => {
  const user = findUserById(req.session.userId);
  if (!user) return res.status(401).json({ message: '未登录或登录已过期' });
  res.json(toPublicUser(user));
});

export default router;
