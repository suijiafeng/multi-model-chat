import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** Forward rejected promises from Express 4 async handlers to the error middleware. */
export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
