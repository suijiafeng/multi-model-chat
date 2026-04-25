import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface LoadEnvOptions {
  cwd?: string;
  repoRoot?: string;
  serverRoot?: string;
  mode?: string;
  targetEnv?: dotenv.DotenvPopulateInput;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultServerRoot = __dirname.includes(`${path.sep}dist${path.sep}`)
  ? path.resolve(__dirname, '..', '..', '..')
  : path.resolve(__dirname, '..');
const defaultRepoRoot = path.resolve(defaultServerRoot, '..');

const envCandidatesForDir = (dir: string, mode: string): string[] => [
  path.join(dir, `.env.${mode}.local`),
  path.join(dir, '.env.local'),
  path.join(dir, `.env.${mode}`),
  path.join(dir, '.env'),
];

export const loadEnvFiles = ({
  cwd = process.cwd(),
  repoRoot = defaultRepoRoot,
  serverRoot = defaultServerRoot,
  mode = (process.env.NODE_ENV || 'development').trim() || 'development',
  targetEnv = process.env as dotenv.DotenvPopulateInput,
}: LoadEnvOptions = {}): string[] => {
  const resolvedCwd = path.resolve(cwd);
  const resolvedRepoRoot = path.resolve(repoRoot);
  const resolvedServerRoot = path.resolve(serverRoot);

  // 优先级（高 -> 低）：进程已有环境变量 > 根目录 .env.<mode>.local / .env.local / .env.<mode> / .env > 旧路径 server/.env
  const candidates =
    resolvedCwd === resolvedRepoRoot || resolvedCwd === resolvedServerRoot
      ? [
          ...envCandidatesForDir(resolvedRepoRoot, mode),
          path.join(resolvedServerRoot, '.env'),
        ]
      : envCandidatesForDir(resolvedCwd, mode);

  const loaded: string[] = [];
  const seen = new Set<string>();
  for (const file of candidates) {
    if (seen.has(file)) continue;
    seen.add(file);
    if (fs.existsSync(file)) {
      dotenv.config({ path: file, processEnv: targetEnv });
      loaded.push(file);
    }
  }
  return loaded;
};

if (process.env.NODE_ENV !== 'test' && !process.env.NODE_TEST_CONTEXT) {
  loadEnvFiles();
}
