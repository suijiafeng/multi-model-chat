import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { findUserByEmail, findUserById, insertUser, updateUserName, updateUserPassword } from '../db.js';
import { revokeSessionsByUserId } from '../sessionStore.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { createRateLimiter, envPositiveInt } from '../middleware/rateLimit.js';
import { isRecord, type PublicUser, type UserRow } from '../types.js';

const router = Router();

const signinLimiter = createRateLimiter({
  windowMs: envPositiveInt('AUTH_SIGNIN_WINDOW_MS', 15 * 60 * 1000),
  max: envPositiveInt('AUTH_SIGNIN_MAX', 10),
  keyFn: (req) => req.ip || 'unknown',
  message: '登录尝试过于频繁',
});

const signupLimiter = createRateLimiter({
  windowMs: envPositiveInt('AUTH_SIGNUP_WINDOW_MS', 60 * 60 * 1000),
  max: envPositiveInt('AUTH_SIGNUP_MAX', 5),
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

const isSignupAllowed = (): boolean => {
  const raw = process.env.ALLOW_SIGNUP?.trim().toLowerCase();
  return raw !== 'false' && raw !== '0';
};

router.get('/config', (_req: Request, res: Response) => {
  res.json({ allowSignup: isSignupAllowed() });
});

router.post('/signup', signupLimiter, asyncHandler(async (req: Request, res: Response) => {
  if (!isSignupAllowed()) {
    res.status(403).json({ message: '当前实例已关闭新用户注册' });
    return;
  }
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
}));

router.post('/signin', signinLimiter, asyncHandler(async (req: Request, res: Response) => {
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
  if (user.disabled) {
    res.status(403).json({ message: '该账号已被禁用，请联系管理员' });
    return;
  }

  establishSession(req, res, user);
}));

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

router.patch('/me', requireAuth, (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const { name } = body;
  if (typeof name !== 'string' || !name.trim()) {
    res.status(400).json({ message: '用户名不能为空' });
    return;
  }
  if (name.trim().length > 100) {
    res.status(400).json({ message: '用户名长度不能超过 100 个字符' });
    return;
  }
  const updated = updateUserName(req.session.userId!, name.trim());
  if (!updated) {
    res.status(404).json({ message: '用户不存在' });
    return;
  }
  res.json(toPublicUser(updated));
});

router.post('/password', requireAuth, asyncHandler(async (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const { currentPassword, newPassword } = body;
  if (typeof currentPassword !== 'string' || !currentPassword) {
    res.status(400).json({ message: '请输入当前密码' });
    return;
  }
  if (typeof newPassword !== 'string' || newPassword.length < 6) {
    res.status(400).json({ message: '新密码长度至少 6 位' });
    return;
  }
  if (newPassword.length > 128) {
    res.status(400).json({ message: '新密码长度不能超过 128 位' });
    return;
  }
  if (currentPassword === newPassword) {
    res.status(400).json({ message: '新密码不能与当前密码相同' });
    return;
  }

  const user = findUserById(req.session.userId!);
  if (!user) {
    res.status(401).json({ message: '未登录或登录已过期' });
    return;
  }
  const matches = await bcrypt.compare(currentPassword, user.password_hash);
  if (!matches) {
    res.status(400).json({ message: '当前密码不正确' });
    return;
  }

  const passwordHash = await bcrypt.hash(newPassword, 10);
  updateUserPassword(user.id, passwordHash);
  const revokedSessions = revokeSessionsByUserId(user.id, req.sessionID);
  res.json({ ok: true, revokedSessions });
}));

export default router;
