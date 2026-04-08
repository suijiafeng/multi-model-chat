import type { UserRow, UserSummary } from '../types.js';
import { db } from './connection.js';

export const findUserByEmail = (email: string): UserRow | undefined =>
  db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase().trim()) as UserRow | undefined;

export const findUserById = (id: string): UserRow | undefined =>
  db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;

export const listUsers = (): UserSummary[] => {
  const rows = db
    .prepare(
      'SELECT id, name, email, profile_image_url, disabled, created_at, updated_at FROM users ORDER BY created_at ASC'
    )
    .all() as Array<Omit<UserRow, 'password_hash'>>;
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    profile_image_url: row.profile_image_url || '',
    disabled: Boolean(row.disabled),
    created_at: row.created_at,
    updated_at: row.updated_at || row.created_at,
  }));
};

export const insertUser = (user: UserRow): UserRow | undefined => {
  const now = user.updated_at || user.created_at;
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, profile_image_url, disabled, created_at, updated_at)
     VALUES (@id, @name, @email, @password_hash, @profile_image_url, @disabled, @created_at, @updated_at)`
  ).run({
    id: user.id,
    name: user.name,
    email: user.email,
    password_hash: user.password_hash,
    profile_image_url: user.profile_image_url || '',
    disabled: user.disabled ? 1 : 0,
    created_at: user.created_at,
    updated_at: now,
  });
  return findUserById(user.id);
};

export const updateUserName = (userId: string, name: string): UserRow | undefined => {
  db.prepare('UPDATE users SET name = ?, updated_at = ? WHERE id = ?').run(
    name.trim(),
    new Date().toISOString(),
    userId
  );
  return findUserById(userId);
};

export const updateUserPassword = (userId: string, passwordHash: string): boolean => {
  const info = db
    .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
    .run(passwordHash, new Date().toISOString(), userId);
  return info.changes > 0;
};

export const setUserDisabled = (userId: string, disabled: boolean): boolean => {
  const info = db
    .prepare('UPDATE users SET disabled = ?, updated_at = ? WHERE id = ?')
    .run(disabled ? 1 : 0, new Date().toISOString(), userId);
  return info.changes > 0;
};

export const deleteUser = (userId: string): boolean => {
  const info = db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  return info.changes > 0;
};
