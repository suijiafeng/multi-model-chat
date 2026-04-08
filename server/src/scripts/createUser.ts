import 'dotenv/config';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { db, findUserByEmail, insertUser } from '../db.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const readArg = (flag: string): string => {
  const idx = process.argv.indexOf(flag);
  if (idx === -1) return '';
  return process.argv[idx + 1] ?? '';
};

const usage = (): never => {
  console.error(
    'Usage: USER_PASSWORD=<password> node dist/server/src/scripts/createUser.js --email <email> --name <name> [--password <password>]'
  );
  process.exit(1);
};

const main = async (): Promise<void> => {
  const email = readArg('--email').trim();
  const name = readArg('--name').trim();
  const password = process.env.USER_PASSWORD || readArg('--password');

  if (!email || !name || !password) usage();
  if (name.length > 100) {
    console.error('Error: 用户名长度不能超过 100 个字符');
    process.exit(1);
  }
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    console.error('Error: 邮箱格式不正确');
    process.exit(1);
  }
  if (password.length < 6 || password.length > 128) {
    console.error('Error: 密码长度需在 6 到 128 位之间');
    process.exit(1);
  }

  const normalizedEmail = email.toLowerCase();
  if (findUserByEmail(normalizedEmail)) {
    console.error(`Error: 该邮箱已被注册 (${normalizedEmail})`);
    process.exit(1);
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = insertUser({
    id: crypto.randomUUID(),
    name,
    email: normalizedEmail,
    password_hash: passwordHash,
    profile_image_url: '',
    created_at: new Date().toISOString(),
  });
  if (!user) {
    console.error('Error: 用户创建失败');
    process.exit(1);
  }

  console.log(
    JSON.stringify({
      id: user.id,
      name: user.name,
      email: user.email,
      created_at: user.created_at,
    })
  );
};

main()
  .catch((err: unknown) => {
    console.error('Error:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      db.close();
    } catch {
    }
  });
