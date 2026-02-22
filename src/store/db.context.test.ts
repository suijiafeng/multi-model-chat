import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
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
import type { BackupSession, ChatMessage } from '../types';

vi.mock('idb', () => ({ openDB: vi.fn() }));
vi.mock('../utils/keyVault', () => ({
  encryptString: async (s: string) => `enc:${s}`,
  decryptString: async (s: string) => s.slice(4),
  encryptJson: async (data: unknown) => JSON.stringify(data),
  decryptJson: async (data: string) => JSON.parse(data),
}));

interface MockRow {
  id: string;
  sessionId?: string;
  timestamp?: string;
  userId?: string;
  contextSummaryEnc?: string;
  compressedUntilId?: string;
  compressedCount?: number;
  enc?: string;
  [key: string]: unknown;
}

interface MockStore {
  get: (id: string) => Promise<MockRow | undefined>;
  getKey: (id: string) => Promise<string | undefined>;
  put: (row: MockRow) => Promise<unknown>;
  add: (row: MockRow) => Promise<unknown>;
  delete: (id: string) => Promise<boolean>;
  index?: () => { openCursor: () => Promise<unknown> };
  records: Map<string, MockRow>;
}

const makeStore = (rows: MockRow[]): MockStore => {
  const records = new Map<string, MockRow>(rows.map((row) => [row.id, row]));
  return {
    get: async (id) => structuredClone(records.get(id)),
    getKey: async (id) => (records.has(id) ? id : undefined),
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
let sessions: MockStore;
let messages: MockStore;

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: (key: string) => (key === 'demo_mode' ? 'true' : null) });
  sessions = makeStore([
    { id: 's', contextSummaryEnc: 'enc:summary', compressedUntilId: 'b', compressedCount: 2 },
    { id: 'other', userId: 'someone-else' },
  ]);
  messages = makeStore([
    ...['a', 'b', 'c'].map((id) => ({ id, sessionId: 's', timestamp: '2026-01-01' })),
    { id: 'x', sessionId: 'other', timestamp: '2025-01-01' },
  ]);
  const objectStore = (name: string) => ({ chatSessions: sessions, chatMessages: messages } as Record<string, MockStore>)[name];
  (openDB as unknown as Mock).mockResolvedValue({
    get: (name: string, id: string) => objectStore(name).get(id),
    put: (name: string, row: MockRow) => objectStore(name).put(row),
    transaction: (name: string) => ({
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
    ['编辑并截断', () => editMessageAndTruncateInDB('s', { id: 'a', isUser: true, text: 'edited' }, ['b', 'c'])],
    ['覆盖旧版本并修改时间', () => saveMessageToDB({ id: 'a', isUser: true, text: '', timestamp: '2026-01-02' }, 's')],
    ['将新消息插到边界前', () => saveMessageToDB({ id: 'z', isUser: true, text: '', timestamp: '2025-12-01' }, 's')],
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
    const branchMessages: ChatMessage[] = [
      { id: 'a', isUser: false, text: 'body', errorMessage: 'detail' },
      { id: 'b', isUser: false, text: 'end' },
    ];
    const { session } = await duplicateSessionBranch({
      sourceSessionId: 's',
      messages: branchMessages,
      compressionState: summary,
    });
    const copy = await getSessionById(session.id);
    const rows = [...messages.records.values()].filter((row) => row.sessionId === session.id);
    expect(copy?.compressedUntilId).toBe(rows[1].id);
    expect(rows[0]).not.toHaveProperty('errorMessage');
    expect(JSON.parse(String(rows[0].enc))).toEqual({ text: 'body', errorMessage: 'detail' });
  });

  it('导入时保留同批重复 ID 的所有消息，丢弃无法唯一定位的摘要', async () => {
    const backup: BackupSession[] = [
      {
        id: 'copy',
        title: '',
        model: '',
        pinned: false,
        systemPrompt: '',
        createdAt: '',
        updatedAt: '',
        ...summary,
        messages: [
          { id: 'b', isUser: true, text: '' },
          { id: 'b', isUser: true, text: '' },
          { id: 'd', isUser: true, text: '' },
          { id: 'd', isUser: true, text: '' },
        ],
      },
    ];
    const result = await importBackupSessions(backup);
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
