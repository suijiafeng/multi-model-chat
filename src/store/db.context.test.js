import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDB } from 'idb';
import {
  deleteMessageFromDB,
  deleteMessagesByIds,
  duplicateSessionBranch,
  editMessageAndTruncateInDB,
  getSessionById,
  importBackupSessions,
  loadMessagesBySessionPaged,
  saveMessageToDB,
  setSessionContextSummary,
} from './db';

vi.mock('idb', () => ({ openDB: vi.fn() }));
vi.mock('../utils/keyVault', () => ({
  encryptString: async (s) => `enc:${s}`,
  decryptString: async (s) => s.slice(4),
  encryptJson: async (data) => JSON.stringify(data),
  decryptJson: async (data) => JSON.parse(data),
}));

// Node 环境模拟当前用到的 idb 存储操作，读取返回副本，避免未提交的对象修改泄漏。
const makeStore = (rows) => {
  const records = new Map(rows.map((row) => [row.id, row]));
  return {
    get: async (id) => structuredClone(records.get(id)),
    getKey: async (id) => records.has(id) ? id : undefined,
    put: async (row) => records.set(row.id, structuredClone(row)),
    add: async (row) => {
      if (records.has(row.id)) throw new Error('duplicate id');
      records.set(row.id, structuredClone(row));
    },
    delete: async (id) => records.delete(id),
    records,
  };
};

const summary = { contextSummary: 'summary', compressedUntilId: 'b', compressedCount: 2 };
let sessions;
let messages;

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: (key) => key === 'demo_mode' ? 'true' : null });
  sessions = makeStore([
    { id: 's', contextSummaryEnc: 'enc:summary', compressedUntilId: 'b', compressedCount: 2 },
    { id: 'other', userId: 'someone-else' },
  ]);
  messages = makeStore([
    ...['a', 'b', 'c'].map((id) => ({ id, sessionId: 's', timestamp: '2026-01-01' })),
    { id: 'x', sessionId: 'other', timestamp: '2025-01-01' },
  ]);
  const objectStore = (name) => ({ chatSessions: sessions, chatMessages: messages })[name];
  openDB.mockResolvedValue({
    get: (name, id) => objectStore(name).get(id),
    put: (name, row) => objectStore(name).put(row),
    transaction: (name) => ({
      objectStore,
      store: objectStore(name),
      abort: vi.fn(),
      done: Promise.resolve(),
    }),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('消息变动与压缩摘要一致性', () => {
  it.each([
    ['删除边界', () => deleteMessageFromDB('b', 's')],
    ['批量删除早期消息', () => deleteMessagesByIds(['x', 'a'], 's')],
    ['编辑并截断', () => editMessageAndTruncateInDB('s', { id: 'a', text: 'edited' }, ['b', 'c'])],
    ['覆盖旧版本并修改时间', () => saveMessageToDB({ id: 'a', timestamp: '2026-01-02' }, 's')],
    ['将新消息插到边界前', () => saveMessageToDB({ id: 'z', timestamp: '2025-12-01' }, 's')],
  ])('%s 清空摘要并递增版本', async (_label, change) => {
    await change();
    expect(await sessions.get('s')).toEqual({ id: 's', contextRevision: 1 });
    expect(await messages.get('x')).toBeDefined();
  });

  it('同一时间戳下按主键区分边界后的消息，拒绝较早版本和其他会话的边界', async () => {
    await deleteMessageFromDB('c', 's');
    expect(await getSessionById('s')).toMatchObject({ ...summary, contextRevision: 1 });
    await expect(setSessionContextSummary('s', { ...summary, expectedRevision: 0 }))
      .rejects.toMatchObject({ status: 409 });
    await expect(setSessionContextSummary('s', { ...summary, compressedUntilId: 'x' }))
      .rejects.toMatchObject({ status: 409 });
    expect(await setSessionContextSummary('s', { ...summary, expectedRevision: 1 })).toBe(2);
  });

  it('分支的边界指向复制后的消息，错误详情与正文一起加密', async () => {
    const { session } = await duplicateSessionBranch({
      sourceSessionId: 's',
      messages: [{ id: 'a', text: 'body', errorMessage: 'detail' }, { id: 'b', text: 'end' }],
      compressionState: summary,
    });
    const copy = await getSessionById(session.id);
    const rows = [...messages.records.values()].filter((row) => row.sessionId === session.id);
    expect(copy.compressedUntilId).toBe(rows[1].id);
    expect(rows[0]).not.toHaveProperty('errorMessage');
    expect(JSON.parse(rows[0].enc)).toEqual({ text: 'body', errorMessage: 'detail' });
  });

  it('导入时保留同批重复 ID 的所有消息，丢弃无法唯一定位的摘要', async () => {
    const result = await importBackupSessions([
      { id: 'copy', ...summary, messages: [{ id: 'b' }, { id: 'b' }, { id: 'd' }, { id: 'd' }] },
    ]);
    expect(result.importedMessages).toBe(4);
    expect([...messages.records.values()].filter((m) => m.sessionId === 'copy')).toHaveLength(4);
    expect(await getSessionById('copy')).not.toHaveProperty('contextSummary');
  });

  it('分页 advance 到末尾直接返回空页', async () => {
    vi.stubGlobal('IDBKeyRange', { bound: vi.fn() });
    const cursor = { advance: vi.fn().mockResolvedValue(null) };
    messages.index = () => ({ openCursor: async () => cursor });
    expect(await loadMessagesBySessionPaged('s', 30, 30)).toEqual([]);
    expect(cursor.advance).toHaveBeenCalledWith(30);
  });
});
