import type { NextFunction, Request, RequestHandler, Response } from 'express';

export interface RateLimiterOptions {
  windowMs?: number;
  max?: number;
  maxEntries?: number;
  keyFn?: (req: Request) => string;
  message?: string;
}

interface RateLimitEntry {
  count: number;
  reset: number;
}

export const envPositiveInt = (name: string, fallback: number): number => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};

export const createRateLimiter = ({
  windowMs = 60 * 1000,
  max = 30,
  maxEntries = 5000,
  keyFn = (req) => req.ip || 'unknown',
  message = '请求过于频繁，请稍后再试',
}: RateLimiterOptions = {}): RequestHandler => {
  const hits = new Map<string, RateLimitEntry>();

  const prune = (now: number): void => {
    if (hits.size < maxEntries) return;
    for (const [k, v] of hits) {
      if (v.reset <= now) hits.delete(k);
    }
    while (hits.size >= maxEntries) {
      const oldestKey = hits.keys().next().value;
      if (oldestKey === undefined) break;
      hits.delete(oldestKey);
    }
  };

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = keyFn(req);

    let entry = hits.get(key);
    if (!entry || entry.reset <= now) {
      prune(now);
      entry = { count: 0, reset: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;

    const remaining = Math.max(0, max - entry.count);
    res.set('X-RateLimit-Limit', String(max));
    res.set('X-RateLimit-Remaining', String(remaining));

    if (entry.count > max) {
      prune(now);
      const retryAfter = Math.ceil((entry.reset - now) / 1000);
      res.set('Retry-After', String(retryAfter));
      res.status(429).json({ message: `${message}（约 ${retryAfter} 秒后重试）` });
      return;
    }

    next();
  };
};
