import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';

// mock 配置中心与 provider 注册表，隔离测试 generateTitle 的组装/兜底逻辑
vi.mock('../store/llmConfig', () => ({
  getConfig: vi.fn(),
  resolveProviderName: vi.fn(() => 'custom'),
}));

const completeMock = vi.fn();
vi.mock('./providers', () => ({
  providerRegistry: {
    getProvider: vi.fn(() => ({ complete: completeMock })),
  },
}));

import { captureChatTarget, cleanGeneratedTitle, generateChatCompletion, generateContextSummary, generateTitle } from './chat';
import { getConfig, resolveProviderName } from '../store/llmConfig';
import { providerRegistry } from './providers';
import { estimateTokens } from '../utils/context';
import type { ChatMessage, StreamCallback } from '../types';

const mockResolveProviderName = resolveProviderName as unknown as Mock;
const mockGetConfig = getConfig as unknown as Mock;
const mockGetProvider = providerRegistry.getProvider as unknown as Mock;

describe('generateTitle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('正式模式：拼接流式 chunk 并剥离首尾引号', async () => {
    completeMock.mockImplementation(async (_params: unknown, callback: StreamCallback) => {
      callback('「周末', undefined);
      callback('旅行计划」', undefined);
      callback('[DONE]');
    });
    const res = await generateTitle({ model: 'gpt', prompt: '帮我做周末旅行计划', chat_id: 'c2' });
    expect(res.data.title).toBe('周末旅行计划');
  });

  it('思考流 chunk 不计入标题', async () => {
    completeMock.mockImplementation(async (_params: unknown, callback: StreamCallback) => {
      callback('让我想想…', { isReasoning: true });
      callback('标题正文');
      callback('[DONE]');
    });
    const res = await generateTitle({ model: 'gpt', prompt: 'x', chat_id: 'c3' });
    expect(res.data.title).toBe('标题正文');
  });

  it('provider 抛错时回退截断兜底', async () => {
    completeMock.mockRejectedValue(new Error('network down'));
    const res = await generateTitle({ model: 'gpt', prompt: '兜底标题内容', chat_id: 'c4' });
    expect(res.data.title).toBe('兜底标题内容');
    expect(res.statusText).toBe('OK');
  });

  it('收到 isError chunk 时回退兜底而不是把错误文案当标题', async () => {
    completeMock.mockImplementation(async (_params: unknown, callback: StreamCallback) => {
      callback('上游返回错误：quota', { isError: true });
      callback('[DONE]');
    });
    const res = await generateTitle({ model: 'gpt', prompt: '正常问题', chat_id: 'c5' });
    expect(res.data.title).toBe('正常问题');
  });

  it('模型输出为空时回退兜底', async () => {
    completeMock.mockImplementation(async (_params: unknown, callback: StreamCallback) => {
      callback('[DONE]');
    });
    const res = await generateTitle({ model: 'gpt', prompt: '  ', chat_id: 'c6' });
    expect(res.data.title).toBe('新对话');
  });

  it('传递 think: false、maxTokens: 60 与超时 AbortSignal', async () => {
    completeMock.mockImplementation(async (_params: unknown, callback: StreamCallback) => {
      callback('简短标题');
      callback('[DONE]');
    });
    await generateTitle({ model: 'gpt', prompt: '帮我写个脚本', chat_id: 'c7' });
    expect(completeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        think: false,
        options: { maxTokens: 60 },
      }),
      expect.any(Function),
      expect.any(AbortSignal)
    );
  });

  it('生图模型直接截断兜底，不额外发起一次生图请求', async () => {
    const res = await generateTitle({ model: 'gpt-image-1', prompt: '在火星弹吉他的橘猫', chat_id: 'c8' });
    expect(completeMock).not.toHaveBeenCalled();
    expect(res.data.title).toBe('在火星弹吉他的橘猫');
  });

  it('清洗标题中的 Markdown 符号、前缀与多行说明，保留标识符下划线', () => {
    expect(cleanGeneratedTitle('OpenAI (`gpt-4o`) 生成页面预览')).toBe('OpenAI (gpt-4o) 生成页面预览');
    expect(cleanGeneratedTitle('**标题：** 「周末旅行计划」\n补充说明')).toBe('周末旅行计划');
    expect(cleanGeneratedTitle('# 修复 use_chat_hook 的竞态')).toBe('修复 use_chat_hook 的竞态');
    expect(cleanGeneratedTitle('__加粗标题__')).toBe('加粗标题');
    expect(cleanGeneratedTitle('标题："API 鉴权排查"')).toBe('API 鉴权排查');
  });

  it('回退标题跳过纯代码围栏并清洗 Markdown', async () => {
    completeMock.mockRejectedValue(new Error('timeout'));
    const res = await generateTitle({
      model: 'gpt',
      prompt: '```ts\nconst answer = 42;\n```',
      chat_id: 'c9',
    });
    expect(res.data.title).toBe('const answer = 42;');
  });
});

describe('长历史压缩和请求路由', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveProviderName.mockReturnValue('backend');
    mockGetConfig.mockReturnValue({ backendActiveProfileId: 'a' });
  });

  it('切换服务商后，所有摘要批次、正文和标题都沿用提交时的模型和服务商', async () => {
    const target = captureChatTarget('model-a');
    const chunks: string[] = [];
    completeMock.mockImplementation(async ({ messages }: { messages: Array<{ content: string }> }, callback: StreamCallback) => {
      chunks.push(messages[0].content);
      mockGetConfig.mockReturnValue({ activeProfileId: 'b' });
      mockResolveProviderName.mockReturnValue('custom');
      callback(`summary-${chunks.length}`);
      callback('[DONE]');
    });
    const text = 'x'.repeat(29000) + '第一段末尾';
    const attachment = '中'.repeat(3200) + '文件末尾';
    const messagesToCompress: ChatMessage[] = [
      { id: 'm1', isUser: true, text, attachments: [{ name: 'long.txt', size: attachment.length, kind: 'text', textContent: attachment, truncated: false }] },
      { id: 'm2', isUser: false, text: '最后决定' },
    ];
    const summary = await generateContextSummary({
      ...target, contextTokens: 4000,
      messagesToCompress,
    });
    expect(chunks.length).toBeGreaterThan(1);
    expect(summary).toBe(`summary-${chunks.length}`);
    expect(chunks.join('')).toContain('第一段末尾');
    expect(chunks.join('')).toContain('文件末尾');
    expect(chunks.at(-1)).toContain('最后决定');
    chunks.forEach((prompt, index) => {
      expect(estimateTokens(prompt) + 600).toBeLessThan(4000);
      if (index) expect(prompt).toContain(`summary-${index}`);
    });
    await generateChatCompletion({ ...target, messages: [{ role: 'user', content: '正文' }] }, vi.fn());
    await generateTitle({ ...target, prompt: '正文' });
    for (const [type] of mockGetProvider.mock.calls) expect(type).toBe('backend');
    for (const [params] of completeMock.mock.calls) {
      expect(params).toMatchObject({ model: 'model-a', profileId: 'a' });
    }
  });

  it('中途批次出错或取消时不返回部分摘要', async () => {
    const params = { messagesToCompress: [{ id: 'm3', isUser: true, text: '整'.repeat(9000) }] };
    completeMock.mockImplementationOnce(async (_: unknown, callback: StreamCallback) => callback('第一批结果'))
      .mockImplementationOnce(async (_: unknown, callback: StreamCallback) => callback('quota', { isError: true }));
    await expect(generateContextSummary(params)).rejects.toThrow('quota');
    const controller = new AbortController();
    completeMock.mockImplementationOnce(async (_: unknown, callback: StreamCallback) => {
      callback('半截摘要');
      controller.abort();
    });
    await expect(generateContextSummary({ ...params, signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
  });
});
