import type { NextFunction, Request, Response } from 'express';
import { findUserById } from '../db.js';

export const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
  const userId = req.session?.userId;
  if (!userId) {
    res.status(401).json({ message: '未登录或登录已过期' });
    return;
  }
  const user = findUserById(userId);
  if (!user || user.disabled) {
    if (req.session) {
      req.session.destroy(() => {
        res.clearCookie('connect.sid');
        res.status(401).json({ message: user?.disabled ? '该账号已被禁用' : '未登录或登录已过期' });
      });
      return;
    }
    res.status(401).json({ message: user?.disabled ? '该账号已被禁用' : '未登录或登录已过期' });
    return;
  }
  next();
};
