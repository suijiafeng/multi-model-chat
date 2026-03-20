import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../types';
import {
  buildContinueConversation,
  isStaleSessionRequest,
  messagesReducer,
  toConversation,
  withSystemPrompt,
} from './chatReducer';

const aiMsg = (overrides: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'a1',
  isUser: false,
  text: 'hello',
  ...overrides,
});

const userMsg = (overrides: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'u1',
  isUser: true,
  text: 'hi',
  ...overrides,
});

describe('messagesReducer', () => {
  it('supports prepend, append error, set text reset, truncate, and remove', () => {
    const initial = [userMsg(), aiMsg({ text: 'part1' })];
    const prepended = messagesReducer(initial, {
      type: 'PREPEND_MESSAGES',
      payload: [userMsg({ id: 'u0', text: 'older' })],
    });
    expect(prepended.map((m) => m.id)).toEqual(['u0', 'u1', 'a1']);

    const withError = messagesReducer(prepended, {
      type: 'APPEND_ERROR',
      id: 'a1',
      payload: 'timeout',
    });
    expect(withError[2].isError).toBe(true);
    expect(withError[2].errorMessage).toBe('timeout');

    const reset = messagesReducer(withError, {
      type: 'SET_TEXT',
      id: 'a1',
      payload: 'recovered',
      model: 'm2',
    });
    expect(reset[2]).toMatchObject({
      text: 'recovered',
      isError: false,
      errorMessage: '',
      model: 'm2',
    });

    const truncated = messagesReducer(reset, { type: 'TRUNCATE_AFTER', id: 'u1' });
    expect(truncated.map((m) => m.id)).toEqual(['u0', 'u1']);

    const removed = messagesReducer(truncated, { type: 'REMOVE_MESSAGE', id: 'u0' });
    expect(removed.map((m) => m.id)).toEqual(['u1']);
  });

  it('tracks multi-version push, select, and pop', () => {
    const base = [userMsg(), aiMsg({ id: 'a1', text: 'v1' })];
    const pushed = messagesReducer(base, { type: 'PUSH_VERSION', id: 'a1', model: 'm2' });
    expect(pushed[1].versions).toHaveLength(2);
    expect(pushed[1].activeVersionIndex).toBe(1);

    const updated = messagesReducer(pushed, { type: 'UPDATE_MESSAGE', id: 'a1', payload: 'v2' });
    expect(updated[1].text).toBe('v2');

    const back = messagesReducer(updated, { type: 'SELECT_VERSION', id: 'a1', index: 0 });
    expect(back[1].text).toBe('v1');

    const popped = messagesReducer(updated, { type: 'POP_VERSION', id: 'a1', restoreIndex: 0 });
    expect(popped[1].versions).toHaveLength(1);
    expect(popped[1].activeVersionIndex).toBe(0);
    expect(popped[1].text).toBe('v1');
  });
});

describe('conversation helpers & stale request guard', () => {
  it('filters errors/empty entries and prepends system prompt', () => {
    const conv = toConversation([
      userMsg({ text: '  ' }),
      userMsg({ id: 'u2', text: 'question' }),
      aiMsg({ id: 'a1', isError: true, text: 'bad' }),
      aiMsg({ id: 'a2', text: 'partial' }),
    ]);
    expect(conv).toEqual([
      { role: 'user', content: 'question' },
      { role: 'assistant', content: 'partial' },
    ]);

    const cont = buildContinueConversation([userMsg(), aiMsg({ text: 'partial' })], '继续');
    expect(cont[cont.length - 1]).toEqual({ role: 'user', content: '继续' });

    expect(withSystemPrompt(conv, '  be brief ')[0]).toEqual({ role: 'system', content: 'be brief' });
    expect(withSystemPrompt(conv, '   ')).toBe(conv);
  });

  it('detects stale session requests by cancelled, version, or session id', () => {
    expect(
      isStaleSessionRequest({
        currentVersion: 2,
        requestVersion: 2,
        currentSessionId: 's1',
        requestSessionId: 's1',
      })
    ).toBe(false);
    expect(
      isStaleSessionRequest({
        cancelled: true,
        currentVersion: 2,
        requestVersion: 2,
        currentSessionId: 's1',
        requestSessionId: 's1',
      })
    ).toBe(true);
    expect(
      isStaleSessionRequest({
        currentVersion: 3,
        requestVersion: 2,
        currentSessionId: 's1',
        requestSessionId: 's1',
      })
    ).toBe(true);
    expect(
      isStaleSessionRequest({
        currentVersion: 2,
        requestVersion: 2,
        currentSessionId: 's2',
        requestSessionId: 's1',
      })
    ).toBe(true);
  });
});
