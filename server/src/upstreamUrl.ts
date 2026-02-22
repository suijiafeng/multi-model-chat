import dns from 'node:dns/promises';
import net from 'node:net';

export class UpstreamUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UpstreamUrlError';
  }
}

const ALLOW_LOCAL = process.env.ALLOW_LOCAL_UPSTREAM === 'true';
const LOCAL_HOSTNAMES = new Set<string>(['localhost', '127.0.0.1', '::1', '[::1]']);

const isPrivateIPv4 = (ip: string): boolean => {
  const [a, b] = ip.split('.').map(Number);
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
};

const isPrivateIPv6 = (ip: string): boolean => {
  const v = ip.toLowerCase();
  if (v === '::1' || v === '::') return true;

  const dotted = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) return isPrivateIPv4(dotted[1]);

  const hex = v.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return isPrivateIPv4(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`);
  }

  if (v.startsWith('fe80')) return true;
  if (/^f[cd]/.test(v)) return true;
  return false;
};

export const isPrivateAddress = (ip: string): boolean => {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateIPv4(ip);
  if (version === 6) return isPrivateIPv6(ip);
  return false;
};

const isLocalHostname = (hostname: string): boolean => LOCAL_HOSTNAMES.has(hostname.toLowerCase());

/** Static validation of user-supplied upstream URL before saving or connecting. */
export function parseUpstreamUrl(raw: unknown): URL {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) throw new UpstreamUrlError('请填写 API 接口地址');

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new UpstreamUrlError('API 接口地址不是合法的 URL（需要带 http:// 或 https:// 前缀）');
  }

  if (url.username || url.password) {
    throw new UpstreamUrlError('API 接口地址中不能包含用户名或密码');
  }

  const host = url.hostname.replace(/^\[|\]$/g, '');

  if (url.protocol === 'https:') {
    if (isPrivateAddress(host)) {
      throw new UpstreamUrlError('不允许指向内网或本机地址');
    }
    return url;
  }

  if (url.protocol === 'http:') {
    if (!ALLOW_LOCAL) {
      throw new UpstreamUrlError(
        '当前部署未开启本机上游（需显式设置 ALLOW_LOCAL_UPSTREAM=true），只允许 https 地址'
      );
    }
    if (!isLocalHostname(host)) {
      throw new UpstreamUrlError('http 只允许用于本机地址（如 http://localhost:11434/v1），其余请使用 https');
    }
    return url;
  }

  throw new UpstreamUrlError('只支持 http / https 协议');
}

async function assertResolvesToPublic(url: URL): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isLocalHostname(host)) return;
  if (net.isIP(host)) return;

  let records: { address: string }[];
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw new UpstreamUrlError(`无法解析域名：${host}`);
  }
  const bad = records.find((r) => isPrivateAddress(r.address));
  if (bad) {
    throw new UpstreamUrlError(`域名 ${host} 解析到了内网地址（${bad.address}），已拒绝`);
  }
}

/** SSRF-hardened fetch: validates URL/DNS and disables redirect following. */
export async function safeFetch(rawUrl: string, init: RequestInit = {}): Promise<Response> {
  const url = parseUpstreamUrl(rawUrl);
  await assertResolvesToPublic(url);

  const response = await fetch(url, { ...init, redirect: 'manual' });

  if (response.status >= 300 && response.status < 400) {
    throw new UpstreamUrlError(
      `上游返回了重定向（${response.status}），出于安全考虑不予跟随；请直接填写最终地址`
    );
  }
  return response;
}
