import type { UserRow } from '../types.js';
import { db } from './connection.js';

export const findUserByEmail = (email: string): UserRow | undefined =>
  db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase().trim()) as UserRow | undefined;

export const findUserById = (id: string): UserRow | undefined =>
  db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;

export const insertUser = (user: UserRow): UserRow | undefined => {
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, profile_image_url, created_at)
     VALUES (@id, @name, @email, @password_hash, @profile_image_url, @created_at)`
  ).run(user);
  return findUserById(user.id);
};
