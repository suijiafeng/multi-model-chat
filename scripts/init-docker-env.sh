#!/usr/bin/env bash
# Run from anywhere; never overwrite an existing deployment file.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

if [[ -e .env || -L .env ]]; then
  printf '%s\n' '.env 已存在，未修改。请确认其中已有独立的 SESSION_SECRET 和 ENCRYPTION_KEY。' >&2
  exit 0
fi
command -v openssl >/dev/null || {
  printf '%s\n' '未找到 openssl。请按 .env.docker.example 手动配置密钥。' >&2
  exit 1
}

umask 077
session_secret=$(openssl rand -hex 32)
encryption_key=$(openssl rand -hex 32)
[[ "$session_secret" =~ ^[0-9a-f]{64}$ && "$encryption_key" =~ ^[0-9a-f]{64}$ ]]
{
  printf 'SESSION_SECRET=%s\nENCRYPTION_KEY=%s\n' "$session_secret" "$encryption_key"
  sed '/^SESSION_SECRET=$/d; /^ENCRYPTION_KEY=$/d' .env.docker.example
} | (set -o noclobber; cat > .env)
printf '%s\n' '已创建 .env（仅当前用户可读写）。下一步：docker compose up -d --build --wait'
