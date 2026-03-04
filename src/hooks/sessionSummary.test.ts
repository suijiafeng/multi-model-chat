import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { getSessionById, loadAllMessagesForSession, setSessionContextSummary } from '../store/db';
import { generateContextSummary } from '../apis/chat';
import { EMPTY_COMPRESSION, updateSessionSummary } from './sessionSummary';
import type { ChatTarget } from '../types';

vi.mock('../store/db', () => ({
  getSessionById: vi.fn(),
  loadAllMessagesForSession: vi.fn(),
  setSessionContextSummary: vi.fn(),
}));
vi.mock('../apis/chat', () => ({ generateContextSummary: vi.fn() }));

const mockGetSessionById = getSessionById as unknown as Mock;
const mockLoadAll = loadAllMessagesForSession as unknown as Mock;
const mockSetSummary = setSessionContextSummary as unknown as Mock;
const mockGenSummary = generateContextSummary as unknown as Mock;

const history = Array.from({ length: 100 }, (_, i) => ({
  id: String(i + 1), isUser: i % 2 === 0, text: `message ${i + 1}`,
}));
const target: ChatTarget = { providerName: 'demo', profileId: '', model: 'demo-assistant' };
const options = {
  sessionId: 's',
  current: EMPTY_COMPRESSION,
  loadedMessages: history.slice(-30),
  target,
  contextTokens: 8000,
  signal: new AbortController().signal,
};

describe('压缩历史快照', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockGetSessionById.mockResolvedValue({ contextRevision: 40 });
    mockLoadAll.mockResolvedValue(history);
    mockGenSummary.mockResolvedValue('完整摘要');
  });

  it('只加载最近 30 条的会话也从第一条开始，按实际消息数保存边界', async () => {
    const result = await updateSessionSummary(options);
    expect(result?.addedCount).toBe(96);
    expect(mockGenSummary.mock.calls[0][0].messagesToCompress).toEqual(history.slice(0, 96));
    expect(setSessionContextSummary).toHaveBeenCalledWith('s', {
      expectedRevision: 40, contextSummary: '完整摘要', compressedCount: 96, compressedUntilId: '96',
    });
  });

  it('增量压缩只处理未总结的历史，累计数不因分页重置', async () => {
    const current = { contextSummary: '旧摘要', compressedUntilId: '90', compressedCount: 90 };
    mockGetSessionById.mockResolvedValue({ ...current, contextRevision: 41 });
    const result = await updateSessionSummary({ ...options, current });
    expect(result).toMatchObject({ addedCount: 6, next: { compressedCount: 96 } });
    expect(mockGenSummary.mock.calls[0][0]).toMatchObject({
      existingSummary: '旧摘要', messagesToCompress: history.slice(90, 96),
    });
  });

  it('取消、历史变化或生成失败都不写回摘要', async () => {
    const controller = new AbortController();
    mockGenSummary.mockImplementationOnce(async () => {
      controller.abort();
      return '过期摘要';
    });
    await expect(updateSessionSummary({ ...options, signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
    mockLoadAll.mockResolvedValueOnce(history.slice(0, -1));
    await expect(updateSessionSummary(options)).rejects.toMatchObject({ status: 409 });
    mockGenSummary.mockRejectedValueOnce(new Error('timeout'));
    await expect(updateSessionSummary(options)).rejects.toThrow('timeout');
    expect(setSessionContextSummary).not.toHaveBeenCalled();
  });

  it('并发保存冲突时不把旧摘要当成功返回，手动编辑也校验历史', async () => {
    mockSetSummary.mockRejectedValueOnce({ status: 409 });
    await expect(updateSessionSummary(options)).rejects.toMatchObject({ status: 409 });
    mockGetSessionById.mockResolvedValue({ contextSummary: '其他标签页', compressedUntilId: '5' });
    await expect(updateSessionSummary({ ...options, editedText: '' })).rejects.toMatchObject({ status: 409 });
    expect(setSessionContextSummary).toHaveBeenCalledTimes(1);
  });
});
