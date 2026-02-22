import type { NextFunction, Request, Response } from 'express';

export const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
  if (!req.session?.userId) {
    res.status(401).json({ message: '未登录或登录已过期' });
    return;
  }
  next();
};
