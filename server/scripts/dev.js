import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tscBin = path.join(
  serverDir,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'tsc.cmd' : 'tsc'
);

const children = [];
let exiting = false;
let serverStarted = false;

const shutdown = (code = 0) => {
  if (exiting) return;
  exiting = true;
  for (const child of children) {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }
  process.exitCode = code;
};

const trackChild = (child) => {
  children.push(child);
  child.on('exit', (code, signal) => {
    if (exiting) return;
    if (signal === 'SIGINT' || signal === 'SIGTERM') {
      shutdown(0);
      return;
    }
    shutdown(code ?? 1);
  });
  return child;
};

const startNodeWatch = () => {
  if (serverStarted || exiting) return;
  serverStarted = true;
  trackChild(
    spawn(process.execPath, ['--watch', 'dist/server/src/index.js'], {
      cwd: serverDir,
      stdio: 'inherit',
    })
  );
};

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;]*[A-Za-z]/g;

const tscChild = trackChild(
  spawn(
    tscBin,
    ['-p', 'tsconfig.build.json', '--watch', '--preserveWatchOutput', '--pretty', '--locale', 'en'],
    {
      cwd: serverDir,
      stdio: ['inherit', 'pipe', 'inherit'],
      shell: process.platform === 'win32',
    }
  )
);

let watchBuffer = '';
tscChild.stdout.on('data', (chunk) => {
  process.stdout.write(chunk);
  if (serverStarted) return;
  watchBuffer = (watchBuffer + chunk.toString('utf8').replace(ANSI_RE, '')).slice(-2048);
  if (watchBuffer.includes('Found 0 errors.')) {
    startNodeWatch();
  }
});

process.once('SIGINT', () => shutdown(0));
process.once('SIGTERM', () => shutdown(0));
