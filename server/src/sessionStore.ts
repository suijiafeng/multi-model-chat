import type Database from 'better-sqlite3';
import session, { type SessionData } from 'express-session';
import { db } from './db.js';

const Store = session.Store;

db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);
`);

const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface SessionRow {
  data: string;
  expires_at: number;
}

export const revokeSessionsByUserId = (userId: string, exceptSid = ''): number => {
  if (!userId) return 0;
  if (exceptSid) {
    const info = db
      .prepare("DELETE FROM sessions WHERE json_extract(data, '$.userId') = ? AND sid != ?")
      .run(userId, exceptSid);
    return info.changes;
  }
  const info = db
    .prepare("DELETE FROM sessions WHERE json_extract(data, '$.userId') = ?")
    .run(userId);
  return info.changes;
};

export class SqliteSessionStore extends Store {
  private _get: Database.Statement<[string], SessionRow>;
  private _set: Database.Statement<[{ sid: string; data: string; expiresAt: number }]>;
  private _touch: Database.Statement<[number, string]>;
  private _destroy: Database.Statement<[string]>;
  private _clearExpired: Database.Statement<[number]>;
  private _timer: ReturnType<typeof setInterval>;

  constructor({ cleanupIntervalMs = 60 * 60 * 1000 }: { cleanupIntervalMs?: number } = {}) {
    super();
    this._get = db.prepare<[string], SessionRow>('SELECT data, expires_at FROM sessions WHERE sid = ?');
    this._set = db.prepare<{ sid: string; data: string; expiresAt: number }>(
      `INSERT INTO sessions (sid, data, expires_at) VALUES (@sid, @data, @expiresAt)
       ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at`
    );
    this._touch = db.prepare<[number, string]>('UPDATE sessions SET expires_at = ? WHERE sid = ?');
    this._destroy = db.prepare<[string]>('DELETE FROM sessions WHERE sid = ?');
    this._clearExpired = db.prepare<[number]>('DELETE FROM sessions WHERE expires_at <= ?');

    this._timer = setInterval(() => this._clearExpired.run(Date.now()), cleanupIntervalMs);
    if (typeof this._timer.unref === 'function') this._timer.unref();
  }

  private _expiresAt(sess: SessionData): number {
    const maxAge = sess?.cookie?.maxAge;
    return Date.now() + (typeof maxAge === 'number' ? maxAge : DEFAULT_TTL_MS);
  }

  override get(sid: string, callback: (err: unknown, session?: SessionData | null) => void): void {
    try {
      const row = this._get.get(sid);
      if (!row) {
        callback(null, null);
        return;
      }
      if (row.expires_at <= Date.now()) {
        this._destroy.run(sid);
        callback(null, null);
        return;
      }
      callback(null, JSON.parse(row.data) as SessionData);
    } catch (err) {
      callback(err);
    }
  }

  override set(sid: string, sess: SessionData, callback?: (err?: unknown) => void): void {
    try {
      this._set.run({ sid, data: JSON.stringify(sess), expiresAt: this._expiresAt(sess) });
      callback?.(null);
    } catch (err) {
      callback?.(err);
    }
  }

  override touch(sid: string, sess: SessionData, callback?: () => void): void {
    try {
      this._touch.run(this._expiresAt(sess), sid);
    } finally {
      callback?.();
    }
  }

  override destroy(sid: string, callback?: (err?: unknown) => void): void {
    try {
      this._destroy.run(sid);
      callback?.(null);
    } catch (err) {
      callback?.(err);
    }
  }
}
