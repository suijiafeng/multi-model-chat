import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { findUserByEmail, findUserById, insertUser } from '../db.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { isRecord, type PublicUser, type UserRow } from '../types.js';

const router = Router();

const envInt = (name: string, fallback: number): number => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};

const signinLimiter = createRateLimiter({
  windowMs: envInt('AUTH_SIGNIN_WINDOW_MS', 15 * 60 * 1000),
  max: envInt('AUTH_SIGNIN_MAX', 10),
  keyFn: (req) => req.ip || 'unknown',
  message: '登录尝试过于频繁',
});

const signupLimiter = createRateLimiter({
  windowMs: envInt('AUTH_SIGNUP_WINDOW_MS', 60 * 60 * 1000),
  max: envInt('AUTH_SIGNUP_MAX', 5),
  keyFn: (req) => req.ip || 'unknown',
  message: '注册尝试过于频繁',
});

const toPublicUser = (user: UserRow): PublicUser => ({
  id: user.id,
  name: user.name,
  email: user.email,
  profile_image_url: user.profile_image_url || '',
});

const establishSession = (req: Request, res: Response, user: UserRow): void => {
  req.session.regenerate((err) => {
    if (err) {
      res.status(500).json({ message: '会话创建失败，请重试' });
      return;
    }
    req.session.userId = user.id;
    res.json(toPublicUser(user));
  });
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.post('/signup', signupLimiter, async (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const { name, email, password, profile_image_url = '' } = body;

  if (typeof name !== 'string' || !name.trim()) {
    res.status(400).json({ message: '用户名不能为空' });
    return;
  }
  if (name.trim().length > 100) {
    res.status(400).json({ message: '用户名长度不能超过 100 个字符' });
    return;
  }
  if (typeof email !== 'string' || !email.trim()) {
    res.status(400).json({ message: '邮箱不能为空' });
    return;
  }
  if (email.trim().length > 254 || !EMAIL_RE.test(email.trim())) {
    res.status(400).json({ message: '邮箱格式不正确' });
    return;
  }
  if (typeof password !== 'string' || password.length < 6) {
    res.status(400).json({ message: '密码长度至少 6 位' });
    return;
  }
  if (password.length > 128) {
    res.status(400).json({ message: '密码长度不能超过 128 位' });
    return;
  }

  const normalizedEmail = email.toLowerCase().trim();
  if (findUserByEmail(normalizedEmail)) {
    res.status(409).json({ message: '该邮箱已被注册' });
    return;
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
  if (!user) {
    res.status(500).json({ message: '用户创建失败，请重试' });
    return;
  }

  establishSession(req, res, user);
});

router.post('/signin', signinLimiter, async (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const { email, password } = body;
  if (typeof email !== 'string' || !email.trim()) {
    res.status(400).json({ message: '邮箱不能为空' });
    return;
  }
  if (typeof password !== 'string' || !password) {
    res.status(400).json({ message: '密码不能为空' });
    return;
  }
  if (email.length > 254 || password.length > 128) {
    res.status(401).json({ message: '邮箱或密码不正确' });
    return;
  }

  const INVALID_CREDENTIALS = { message: '邮箱或密码不正确' };
  const DUMMY_HASH = '$2b$10$C6UzMDM.H6dfI/f/IKcEeO7kC0iRfYIqyaJZ5ZP1r0Xj6C0kANAAm';
  const user = findUserByEmail(email);
  const matches = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !matches) {
    res.status(401).json(INVALID_CREDENTIALS);
    return;
  }

  establishSession(req, res, user);
});

router.post('/signout', (req: Request, res: Response) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.json({ ok: true });
  });
});

router.get('/me', requireAuth, (req: Request, res: Response) => {
  const user = findUserById(req.session.userId!);
  if (!user) {
    res.status(401).json({ message: '未登录或登录已过期' });
    return;
  }
  res.json(toPublicUser(user));
});

export default router;
