import { describe, it, expect, vi } from 'vitest';

vi.mock('../store/db', () => ({
  getAllSessions: vi.fn(),
  loadAllMessagesForSession: vi.fn(),
  importBackupSessions: vi.fn(),
}));

const mockIsServerAccountSession = vi.fn(() => false);
vi.mock('../store/llmConfig', () => ({
  isServerAccountSession: () => mockIsServerAccountSession(),
}));

import {
  importSessionsFromJson,
  MAX_REMOTE_BACKUP_BYTES,
  validateBackupPayload,
} from './backup';

describe('validateBackupPayload', () => {
  it('validates and normalizes valid backup sessions and messages', () => {
    const out = validateBackupPayload({
      version: 1,
      sessions: [
        {
          id: 's1',
          title: '  测试会话  ',
          model: 'gpt-5',
          pinned: 1,
          systemPrompt: 'keep brief',
          messages: [
            { id: 'm1', isUser: true, text: 'hello' },
            {
              id: 'm2',
              isUser: false,
              text: 'hi',
              model: 'claude-sonnet-4',
              thinkingMs: 2400,
              errorMessage: '',
              versions: [{ text: 'old' }, { text: 'hi', model: 'claude-sonnet-4' }],
              activeVersionIndex: 1,
              usage: { promptTokens: 5, completionTokens: 2 },
            },
          ],
        },
      ],
    });

    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      id: 's1',
      title: '测试会话',
      model: 'gpt-5',
      pinned: true,
      systemPrompt: 'keep brief',
    });
    expect(out[0].messages).toHaveLength(2);
    expect(out[0].messages[1].usage).toEqual({ promptTokens: 5, completionTokens: 2 });
    expect(out[0].messages[1].model).toBe('claude-sonnet-4');
    expect(out[0].messages[1].thinkingMs).toBe(2400);
    expect(out[0].messages[1].versions).toHaveLength(2);
    expect(out[0].messages[1].activeVersionIndex).toBe(1);
  });

  it('rejects malformed backup payloads without sessions array', () => {
    expect(() => validateBackupPayload(null)).toThrow('缺少 sessions 列表');
    expect(() => validateBackupPayload({})).toThrow('缺少 sessions 列表');
    expect(() => validateBackupPayload({ sessions: 'bad' })).toThrow('缺少 sessions 列表');
  });

  it('provides safe defaults for missing optional fields', () => {
    const out = validateBackupPayload({
      sessions: [{ messages: [{ text: 'orphan' }] }],
    });
    expect(out[0].title).toBe('新对话');
    expect(out[0].pinned).toBe(false);
    expect(out[0].messages[0]).toMatchObject({ id: '', isUser: false, text: 'orphan' });
  });

  it('preserves contextSummary compression metadata when present', () => {
    const out = validateBackupPayload({
      sessions: [
        {
          id: 's-comp',
          title: 'Long chat',
          contextSummary: '  - Key decision  ',
          compressedUntilId: 'm4',
          compressedCount: 4,
          messages: [],
        },
      ],
    });
    expect(out[0]).toMatchObject({
      contextSummary: '- Key decision',
      compressedUntilId: 'm4',
      compressedCount: 4,
    });
  });

  it('sanitizes malformed nested images, attachments, usage, and versions', () => {
    const out = validateBackupPayload({
      sessions: [
        {
          id: 's-nested',
          title: 'Nested validation',
          messages: [
            {
              id: 'm1',
              isUser: true,
              text: 'check',
              images: [null, { name: 'missing-url' }, { name: 'ok.png', dataUrl: 'data:image/png;base64,abc' }],
              attachments: [
                { name: 'bad-kind', kind: 'exe', textContent: 'x' },
                { name: 'doc.pdf', kind: 'pdf', size: -5, textContent: 'hello', truncated: 1 },
              ],
              usage: { promptTokens: 'bad', completionTokens: 12, durationMs: Infinity },
              versions: [
                'invalid',
                {
                  text: 'v1',
                  thinkingMs: 500,
                  images: [null, { name: 'gen.png', dataUrl: 'data:image/png;base64,xyz' }],
                  usage: { totalTokens: 7 },
                },
              ],
            },
          ],
        },
      ],
    });

    const msg = out[0].messages[0];
    expect(msg.images).toEqual([{ name: 'ok.png', dataUrl: 'data:image/png;base64,abc' }]);
    expect(msg.attachments).toEqual([
      { name: 'doc.pdf', size: 0, kind: 'pdf', textContent: 'hello', truncated: true },
    ]);
    expect(msg.usage).toEqual({ completionTokens: 12 });
    expect(msg.versions).toEqual([
      {
        text: 'v1',
        reasoning: '',
        thinkingMs: 500,
        model: '',
        errorMessage: '',
        isError: false,
        interrupted: false,
        images: [{ name: 'gen.png', dataUrl: 'data:image/png;base64,xyz' }],
        usage: { totalTokens: 7 },
      },
    ]);
  });
});

describe('importSessionsFromJson', () => {
  it('rejects empty files before parsing', async () => {
    mockIsServerAccountSession.mockReturnValue(false);
    const emptyFile = new File([], 'empty.json', { type: 'application/json' });
    await expect(importSessionsFromJson(emptyFile)).rejects.toThrow('备份文件为空');
  });

  it('rejects oversized backup files in hosted mode before reading into memory', async () => {
    mockIsServerAccountSession.mockReturnValue(true);
    const fakeLargeFile = {
      size: MAX_REMOTE_BACKUP_BYTES + 1,
      text: vi.fn(),
    } as unknown as File;
    await expect(importSessionsFromJson(fakeLargeFile)).rejects.toThrow('25 MB');
    expect(fakeLargeFile.text).not.toHaveBeenCalled();
  });
});
