const DB_NAME = 'keyVault';
const STORE = 'keys';
const MASTER_ID = 'master';
const PREFIX = 'enc:';

export class WebCryptoUnavailableError extends Error {
  constructor() {
    super('Web Crypto is unavailable for local encrypted storage');
    this.name = 'WebCryptoUnavailableError';
  }
}

let masterKeyPromise: Promise<CryptoKey> | null = null;

const openDb = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const idbGet = (db: IDBDatabase, key: string): Promise<CryptoKey | undefined> =>
  new Promise((resolve, reject) => {
    const req = db.transaction(STORE).objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result as CryptoKey | undefined);
    req.onerror = () => reject(req.error);
  });

const idbPut = (db: IDBDatabase, key: string, value: CryptoKey): Promise<void> =>
  new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readwrite').objectStore(STORE).put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });

export const getMasterKey = (): Promise<CryptoKey> => {
  if (!masterKeyPromise) {
    masterKeyPromise = (async () => {
      const db = await openDb();
      let key = await idbGet(db, MASTER_ID);
      if (!key) {
        key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
          'encrypt',
          'decrypt',
        ]);
        await idbPut(db, MASTER_ID, key);
      }
      return key;
    })();
    masterKeyPromise.catch(() => {
      masterKeyPromise = null;
    });
  }
  return masterKeyPromise;
};

const bytesToB64 = (bytes: ArrayBuffer | Uint8Array): string => {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  const CHUNK_SIZE = 0x8000;
  for (let i = 0; i < arr.length; i += CHUNK_SIZE) {
    binary += String.fromCharCode(...arr.subarray(i, i + CHUNK_SIZE));
  }
  return btoa(binary);
};

const b64ToBytes = (b64: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

export const isEncrypted = (stored: unknown): stored is string =>
  typeof stored === 'string' && stored.startsWith(PREFIX);

export const encryptString = async (plain: string, key?: CryptoKey): Promise<string> => {
  if (!plain) return '';
  const webCrypto = globalThis.crypto;
  if (!webCrypto?.subtle) throw new WebCryptoUnavailableError();
  const master = key || (await getMasterKey());
  const iv = webCrypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const ct = await webCrypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    master,
    new TextEncoder().encode(plain)
  );
  return `${PREFIX}${bytesToB64(iv)}:${bytesToB64(ct)}`;
};

export const decryptString = async (stored: unknown, key?: CryptoKey): Promise<string> => {
  if (!isEncrypted(stored)) return '';
  try {
    const [ivB64, ctB64] = stored.slice(PREFIX.length).split(':');
    if (!ivB64 || !ctB64) return '';
    const master = key || (await getMasterKey());
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64ToBytes(ivB64) },
      master,
      b64ToBytes(ctB64)
    );
    return new TextDecoder().decode(plain);
  } catch {
    return '';
  }
};

export const encryptJson = async (value: unknown, key?: CryptoKey): Promise<string> =>
  encryptString(JSON.stringify(value), key);

export const decryptJson = async (stored: unknown, key?: CryptoKey): Promise<unknown> => {
  const plain = await decryptString(stored, key);
  if (!plain) return null;
  try {
    return JSON.parse(plain) as unknown;
  } catch {
    return null;
  }
};
