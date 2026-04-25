import '../loadEnv.js';
import bcrypt from 'bcryptjs';
import {
  db,
  deleteUser,
  findUserByEmail,
  listUsers,
  setUserDisabled,
  updateUserPassword,
} from '../db.js';
import { revokeSessionsByUserId } from '../sessionStore.js';

const readArg = (flag: string): string => {
  const idx = process.argv.indexOf(flag);
  if (idx === -1) return '';
  return process.argv[idx + 1] ?? '';
};

const usage = (): never => {
  console.error(
    [
      'Usage:',
      '  node dist/server/src/scripts/manageUsers.js list',
      '  node dist/server/src/scripts/manageUsers.js disable --email <email>',
      '  node dist/server/src/scripts/manageUsers.js enable --email <email>',
      '  USER_PASSWORD=<new> node dist/server/src/scripts/manageUsers.js reset-password --email <email>',
      '  node dist/server/src/scripts/manageUsers.js delete --email <email>',
    ].join('\n')
  );
  process.exit(1);
};

const requireUserByEmail = (email: string) => {
  const normalized = email.trim().toLowerCase();
  if (!normalized) usage();
  const user = findUserByEmail(normalized);
  if (!user) {
    console.error(`Error: 未找到邮箱为 ${normalized} 的账号`);
    process.exit(1);
  }
  return user;
};

const main = async (): Promise<void> => {
  const command = (process.argv[2] || '').trim().toLowerCase();
  const email = readArg('--email');

  switch (command) {
    case 'list': {
      console.log(JSON.stringify(listUsers(), null, 2));
      return;
    }
    case 'disable': {
      const user = requireUserByEmail(email);
      setUserDisabled(user.id, true);
      const revokedSessions = revokeSessionsByUserId(user.id);
      console.log(JSON.stringify({ ok: true, action: 'disable', email: user.email, revokedSessions }));
      return;
    }
    case 'enable': {
      const user = requireUserByEmail(email);
      setUserDisabled(user.id, false);
      console.log(JSON.stringify({ ok: true, action: 'enable', email: user.email }));
      return;
    }
    case 'reset-password': {
      const user = requireUserByEmail(email);
      const password = process.env.USER_PASSWORD || readArg('--password');
      if (!password || password.length < 6 || password.length > 128) {
        console.error('Error: 请通过 USER_PASSWORD 或 --password 提供 6 到 128 位的新密码');
        process.exit(1);
      }
      const passwordHash = await bcrypt.hash(password, 10);
      updateUserPassword(user.id, passwordHash);
      const revokedSessions = revokeSessionsByUserId(user.id);
      console.log(
        JSON.stringify({ ok: true, action: 'reset-password', email: user.email, revokedSessions })
      );
      return;
    }
    case 'delete': {
      const user = requireUserByEmail(email);
      const revokedSessions = revokeSessionsByUserId(user.id);
      const deleted = deleteUser(user.id);
      console.log(
        JSON.stringify({ ok: deleted, action: 'delete', email: user.email, revokedSessions })
      );
      return;
    }
    default:
      usage();
  }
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
