import { describe, it, expect, vi } from 'vitest';

// useChat.ts 顶层会引入 db 等浏览器依赖，测试纯函数时全部 mock 掉
vi.mock('../apis/chat', () => ({ generateChatCompletion: vi.fn(), generateTitle: vi.fn() }));
vi.mock('../store/db', () => ({
  saveMessageToDB: vi.fn(),
  loadMessagesBySessionPaged: vi.fn(),
  updateSessionTitle: vi.fn(),
  touchSession: vi.fn(),
  deleteMessageFromDB: vi.fn(),
  deleteMessagesByIds: vi.fn(),
  editMessageAndTruncateInDB: vi.fn(),
  duplicateSessionBranch: vi.fn(),
  getSessionById: vi.fn(),
}));
vi.mock('../store/llmConfig', () => ({
  getConfig: vi.fn(() => ({})),
  useLlmConfig: vi.fn(() => ({ contextTokens: 8000 })),
}));
vi.mock('../utils/context', () => ({
  trimConversation: vi.fn((m) => m),
  trimConversationWithStats: vi.fn((m) => ({
    messages: m,
    totalTokens: 0,
    keptTokens: 0,
    droppedCount: 0,
    budget: 8000,
    ratio: 0,
  })),
  estimateTokens: vi.fn(() => 0),
}));
vi.mock('../utils/attachments', () => ({ buildUserContent: vi.fn((t) => t) }));
vi.mock('../locales/i18n', () => ({ default: { t: (k: string) => k } }));

import type { ChatMessage, ConversationMessage } from '../types';

import {
  withSystemPrompt,
  toConversation,
  buildContinueConversation,
  messagesReducer,
  isStaleSessionRequest,
  getMessageVersions,
  getActiveVersionIndex,
  pushNewMessageVersion,
  selectMessageVersion,
  popVersionAndRestore,
} from './useChat';

describe('withSystemPrompt', () => {
  const conversation: ConversationMessage[] = [{ role: 'user', content: 'hi' }];

  it('非空时前置一条 system 消息', () => {
    expect(withSystemPrompt(conversation, '你是翻译')).toEqual([
      { role: 'system', content: '你是翻译' },
      { role: 'user', content: 'hi' },
    ]);
  });

  it('空/空白时原样返回', () => {
    expect(withSystemPrompt(conversation, '')).toBe(conversation);
    expect(withSystemPrompt(conversation, '   ')).toBe(conversation);
    expect(withSystemPrompt(conversation, undefined)).toBe(conversation);
  });

  it('首尾空白被裁剪', () => {
    expect(withSystemPrompt(conversation, '  提示词  ')[0].content).toBe('提示词');
  });
});

describe('toConversation', () => {
  it('过滤错误消息与空消息，避免污染模型上下文', () => {
    const res = toConversation([
      { id: '1', isUser: true, text: '你好' },
      { id: '2', isUser: false, text: '请求失败：429', isError: true },
      { id: '3', isUser: false, text: '   ' },
      { id: '4', isUser: false, text: '正常回复' },
    ]);
    expect(res).toEqual([
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '正常回复' },
    ]);
  });
});

describe('buildContinueConversation', () => {
  it('末尾为 assistant 消息时补充续写指令', () => {
    const res = buildContinueConversation(
      [
        { id: '1', isUser: true, text: '写一段话' },
        { id: '2', isUser: false, text: '第一部分' },
      ],
      '请继续'
    );
    expect(res).toEqual([
      { role: 'user', content: '写一段话' },
      { role: 'assistant', content: '第一部分' },
      { role: 'user', content: '请继续' },
    ]);
  });

  it('末尾为 user 或为空时不追加续写指令', () => {
    expect(buildContinueConversation([{ id: '1', isUser: true, text: '你好' }], '请继续')).toEqual([
      { role: 'user', content: '你好' },
    ]);
    expect(buildContinueConversation([], '请继续')).toEqual([]);
  });
});

describe('messagesReducer SET_TEXT', () => {
  it('重新生成清空 AI 回复时同步重置 reasoning、usage 与 interrupted', () => {
    const state: ChatMessage[] = [
      {
        id: 'u1',
        isUser: true,
        text: '旧问题',
        images: [{ name: 'a.png', dataUrl: '' }],
      },
      {
        id: 'a1',
        isUser: false,
        text: '旧回答',
        reasoning: '旧思考',
        usage: { totalTokens: 10 },
        interrupted: true,
        isError: true,
      },
    ];
    const afterAiReset = messagesReducer(state, { type: 'SET_TEXT', id: 'a1', payload: '' });
    expect(afterAiReset[1]).toEqual({
      id: 'a1',
      isUser: false,
      text: '',
      errorMessage: '',
      reasoning: '',
      thinkingMs: null,
      usage: null,
      interrupted: false,
      isError: false,
    });

    const afterUserEdit = messagesReducer(state, { type: 'SET_TEXT', id: 'u1', payload: '新问题' });
    expect(afterUserEdit[0]).toEqual({
      id: 'u1',
      isUser: true,
      text: '新问题',
      images: [{ name: 'a.png', dataUrl: '' }],
      isError: false,
    });
  });
});

describe('isStaleSessionRequest', () => {
  it('当前会话与请求代际一致且未取消时返回 false', () => {
    expect(
      isStaleSessionRequest({
        cancelled: false,
        currentVersion: 3,
        requestVersion: 3,
        currentSessionId: 's1',
        requestSessionId: 's1',
      })
    ).toBe(false);
  });

  it('快速切换 A->B、A->/new 或 A->B->A 往返后旧请求一律判定过期', () => {
    // 已取消
    expect(
      isStaleSessionRequest({
        cancelled: true,
        currentVersion: 3,
        requestVersion: 3,
        currentSessionId: 's1',
        requestSessionId: 's1',
      })
    ).toBe(true);
    // 切到 B 或 /new：sessionId 不匹配
    expect(
      isStaleSessionRequest({
        cancelled: false,
        currentVersion: 4,
        requestVersion: 3,
        currentSessionId: 's2',
        requestSessionId: 's1',
      })
    ).toBe(true);
    // A -> B -> A 往返：sessionId 恰好相同但 version 已推进
    expect(
      isStaleSessionRequest({
        cancelled: false,
        currentVersion: 5,
        requestVersion: 3,
        currentSessionId: 's1',
        requestSessionId: 's1',
      })
    ).toBe(true);
  });
});

describe('messagesReducer SET_META & APPEND_ERROR', () => {
  it('SET_META 写入 thinkingMs 与 model，APPEND_ERROR 保留已有正文并分离 errorMessage', () => {
    const initial = [{ id: 'a1', isUser: false, text: '半截正文' }];
    const withMeta = messagesReducer(initial, {
      type: 'SET_META',
      id: 'a1',
      payload: { thinkingMs: 4200, model: 'claude-sonnet-4' },
    });
    expect(withMeta[0].thinkingMs).toBe(4200);
    expect(withMeta[0].model).toBe('claude-sonnet-4');

    const withErr = messagesReducer(withMeta, {
      type: 'APPEND_ERROR',
      id: 'a1',
      payload: '上游连接中断',
    });
    expect(withErr[0].text).toBe('半截正文');
    expect(withErr[0].errorMessage).toBe('上游连接中断');
    expect(withErr[0].isError).toBe(true);

    const reset = messagesReducer(withErr, {
      type: 'SET_TEXT',
      id: 'a1',
      payload: '',
      model: 'gpt-5',
    });
    expect(reset[0]).toMatchObject({
      id: 'a1',
      text: '',
      errorMessage: '',
      thinkingMs: null,
      model: 'gpt-5',
      isError: false,
    });
  });
});

describe('response versioning', () => {
  it('PUSH_VERSION preserves previous reply, streams into active slot, and SELECT_VERSION switches cleanly', () => {
    const initial = [
      {
        id: 'a1',
        isUser: false,
        text: 'Answer from GPT',
        reasoning: 'GPT thought',
        thinkingMs: 1200,
        model: 'gpt-5',
        usage: { totalTokens: 42 },
      },
    ];
    let state = messagesReducer(initial, { type: 'PUSH_VERSION', id: 'a1', model: 'claude-sonnet-4' });
    expect(getMessageVersions(state[0])).toHaveLength(2);
    expect(getActiveVersionIndex(state[0])).toBe(1);
    expect(state[0].text).toBe('');
    expect(state[0].model).toBe('claude-sonnet-4');

    state = messagesReducer(state, { type: 'UPDATE_MESSAGE', id: 'a1', payload: 'Answer from Claude' });
    state = messagesReducer(state, { type: 'SET_USAGE', id: 'a1', payload: { totalTokens: 60 } });
    expect(state[0].versions?.[1].text).toBe('Answer from Claude');
    expect(state[0].versions?.[0].text).toBe('Answer from GPT');

    state = messagesReducer(state, { type: 'SELECT_VERSION', id: 'a1', index: 0 });
    expect(getActiveVersionIndex(state[0])).toBe(0);
    expect(state[0].text).toBe('Answer from GPT');
    expect(state[0].model).toBe('gpt-5');
    expect(state[0].usage).toEqual({ totalTokens: 42 });

    const popped = popVersionAndRestore(
      pushNewMessageVersion(state[0], 'deepseek-r1'),
      0
    );
    expect(getMessageVersions(popped)).toHaveLength(2);
    expect(getActiveVersionIndex(popped)).toBe(0);
    expect(popped.text).toBe('Answer from GPT');
    expect(selectMessageVersion(popped, 99).activeVersionIndex).toBe(1);

    const imageMsg: ChatMessage = {
      id: 'img-1',
      isUser: false,
      text: '',
      model: 'gpt-image-1',
      images: [{ name: 'cat.png', dataUrl: 'data:image/png;base64,abc' }],
    };
    const pushedImage = pushNewMessageVersion(imageMsg, 'gpt-image-1');
    expect(pushedImage.images).toEqual([]);
    const restoredImage = popVersionAndRestore(pushedImage, 0);
    expect(restoredImage.images).toEqual([{ name: 'cat.png', dataUrl: 'data:image/png;base64,abc' }]);
  });
});
