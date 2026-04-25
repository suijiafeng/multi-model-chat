#!/usr/bin/env bash
# Run from anywhere; never overwrite an existing deployment file.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

if [[ -e .env || -L .env ]]; then
  session_val=$(grep -E '^[[:space:]]*SESSION_SECRET=' .env 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '[:space:]"'\''' || true)
  enc_val=$(grep -E '^[[:space:]]*ENCRYPTION_KEY=' .env 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '[:space:]"'\''' || true)
  if [[ -n "$session_val" \
    && "$session_val" != "change-me-to-a-long-random-string" \
    && "$session_val" != "dev-only-insecure-secret" \
    && "$enc_val" =~ ^[0-9a-fA-F]{64}$ \
    && "$enc_val" != "0000000000000000000000000000000000000000000000000000000000000000" ]]; then
    printf '%s\n' '.env 已存在且已配置有效密钥，未修改。' >&2
    exit 0
  fi
  printf '%s\n' '错误：.env 已存在，但缺少有效的 SESSION_SECRET 或 64 位十六进制 ENCRYPTION_KEY。' >&2
  printf '%s\n' '请参照 .env.example 补齐两项密钥，或备份移除旧 .env 后重新运行本脚本。' >&2
  exit 1
fi
command -v openssl >/dev/null || {
  printf '%s\n' '未找到 openssl。请按 .env.example 手动配置密钥。' >&2
  exit 1
}

umask 077
session_secret=$(openssl rand -hex 32)
encryption_key=$(openssl rand -hex 32)
[[ "$session_secret" =~ ^[0-9a-f]{64}$ && "$encryption_key" =~ ^[0-9a-f]{64}$ ]]
awk -v s="$session_secret" -v e="$encryption_key" '
  /^SESSION_SECRET=$/ { print "SESSION_SECRET=" s; next }
  /^ENCRYPTION_KEY=$/ { print "ENCRYPTION_KEY=" e; next }
  { print }
' .env.example | (set -o noclobber; cat > .env)
printf '%s\n' '已创建 .env（仅当前用户可读写）。下一步：本地联调运行 npm run dev:all，或 Docker 部署运行 docker compose up -d --build --wait'
