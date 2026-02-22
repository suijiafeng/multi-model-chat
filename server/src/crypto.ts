import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const PLACEHOLDER_KEY = '0'.repeat(64);

const getKey = (): Buffer => {
  const hex = process.env.ENCRYPTION_KEY;
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('ENCRYPTION_KEY 未配置或不是 64 位十六进制（32 字节），请用 `openssl rand -hex 32` 生成');
  }
  if (hex === PLACEHOLDER_KEY) {
    throw new Error('ENCRYPTION_KEY 仍是 .env.example 的占位值（全 0），请替换成真实随机密钥后再启动');
  }
  return Buffer.from(hex, 'hex');
};

export const validateEncryptionKey = (): void => {
  getKey();
};

/** Encrypt plaintext into "iv:authTag:ciphertext" hex format; empty strings pass through. */
export const encrypt = (plainText: string): string => {
  if (!plainText) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [iv.toString('hex'), authTag.toString('hex'), encrypted.toString('hex')].join(':');
};

/** Decrypt output from encrypt(); returns empty string on invalid format or key mismatch. */
export const decrypt = (stored: string): string => {
  if (!stored) return '';
  try {
    const [ivHex, authTagHex, dataHex] = stored.split(':');
    if (!ivHex || !authTagHex || dataHex === undefined) return '';
    const decipher = crypto.createDecipheriv(ALGORITHM, getKey(), Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
};
