import type { NextFunction, Request, RequestHandler, Response } from 'express';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const normalizeOrigin = (value: string): string | null => {
  const trimmed = value.trim();
  if (!trimmed || trimmed === 'null') return null;
  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
};

export const createSameOriginGuard = (allowedOrigins: readonly string[] = []): RequestHandler => {
  const allowSet = new Set<string>();
  for (const raw of allowedOrigins) {
    const normalized = normalizeOrigin(raw);
    if (normalized) allowSet.add(normalized);
  }

  return (req: Request, res: Response, next: NextFunction) => {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }

    const rawOrigin = req.get('origin');
    if (rawOrigin === undefined) {
      next();
      return;
    }

    const requestOrigin = normalizeOrigin(rawOrigin);
    if (!requestOrigin) {
      res.status(403).json({ message: '已拒绝跨站请求' });
      return;
    }

    const host = req.get('host');
    const selfOrigin = host ? normalizeOrigin(`${req.protocol}://${host}`) : null;
    if (requestOrigin === selfOrigin || allowSet.has(requestOrigin)) {
      next();
      return;
    }

    res.status(403).json({ message: '已拒绝跨站请求' });
  };
};
