import type { NextFunction, Request, RequestHandler, Response } from 'express';

// Express 4 不会捕获 async 路由里的 rejected promise
export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
