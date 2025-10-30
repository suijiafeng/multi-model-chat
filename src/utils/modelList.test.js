import { describe, it, expect } from 'vitest';
import {
  normalizeOpenAiUrls,
  isNonChatModel,
  filterChatModels,
  pickProbeModel,
  usesMaxCompletionTokens,
  buildProbeBody,
  isTokenLimitParamError,
  maskApiKey,
} from './modelList';

describe('normalizeOpenAiUrls', () => {
  it('normalizes base URL with and without trailing slash', () => {
    expect(normalizeOpenAiUrls('https://api.openai.com/v1/')).toEqual({
      base: 'https://api.openai.com/v1',
      modelsUrl: 'https://api.openai.com/v1/models',
      chatUrl: 'https://api.openai.com/v1/chat/completions',
    });
  });

  it('strips trailing /chat/completions when computing modelsUrl', () => {
    expect(normalizeOpenAiUrls('https://api.example.com/v1/chat/completions/')).toEqual({
      base: 'https://api.example.com/v1',
      modelsUrl: 'https://api.example.com/v1/models',
      chatUrl: 'https://api.example.com/v1/chat/completions',
    });
  });
});

describe('isNonChatModel & filterChatModels', () => {
  it('identifies audio, image, embedding, moderation, and realtime models', () => {
    expect(isNonChatModel('whisper-1')).toBe(true);
    expect(isNonChatModel('tts-1-hd')).toBe(true);
    expect(isNonChatModel('dall-e-3')).toBe(true);
    expect(isNonChatModel('text-embedding-3-small')).toBe(true);
    expect(isNonChatModel('omni-moderation-latest')).toBe(true);
    expect(isNonChatModel('gpt-4o-realtime-preview')).toBe(true);
    expect(isNonChatModel('BAAI/bge-m3-reranker')).toBe(true);
    expect(isNonChatModel('gpt-5')).toBe(false);
    expect(isNonChatModel('openai/gpt-5-mini')).toBe(false);
  });

  it('dedupes and filters non-chat models while keeping chat models', () => {
    expect(
      filterChatModels([
        'whisper-1',
        'dall-e-3',
        'gpt-5',
        'gpt-5',
        'text-embedding-3-large',
        'gpt-5-mini',
      ])
    ).toEqual(['gpt-5', 'gpt-5-mini']);
  });

  it('falls back to original deduped list when all ids look non-chat', () => {
    expect(filterChatModels(['custom-embed', 'custom-embed'])).toEqual(['custom-embed']);
  });
});

describe('pickProbeModel', () => {
  it('prioritizes selectedModel then enabledModels', () => {
    expect(
      pickProbeModel({
        selectedModel: 'gpt-5-mini',
        enabledModels: ['gpt-5'],
        fetchedIds: ['whisper-1', 'gpt-5'],
      })
    ).toBe('gpt-5-mini');

    expect(
      pickProbeModel({
        selectedModel: '',
        enabledModels: ['gpt-5'],
        fetchedIds: ['whisper-1'],
      })
    ).toBe('gpt-5');
  });

  it('skips non-chat fetched models and prefers matching fallback', () => {
    expect(
      pickProbeModel({
        fetchedIds: ['whisper-1', 'dall-e-3', 'text-embedding-3-small', 'gpt-5', 'gpt-5-mini'],
        fallbackModels: ['gpt-5', 'gpt-5-mini'],
      })
    ).toBe('gpt-5');

    expect(
      pickProbeModel({
        fetchedIds: ['whisper-1', 'dall-e-3', 'gpt-4.1-mini'],
        fallbackModels: ['gpt-5'],
      })
    ).toBe('gpt-4.1-mini');
  });

  it('falls back to first fetched or fallback model when no chat filter match exists', () => {
    expect(pickProbeModel({ fetchedIds: ['whisper-1'] })).toBe('whisper-1');
    expect(pickProbeModel({ fallbackModels: ['gpt-5-mini'] })).toBe('gpt-5-mini');
    expect(pickProbeModel({})).toBe('');
  });
});

describe('usesMaxCompletionTokens & buildProbeBody & isTokenLimitParamError', () => {
  it('detects OpenAI reasoning and GPT-5+ models', () => {
    expect(usesMaxCompletionTokens('gpt-5')).toBe(true);
    expect(usesMaxCompletionTokens('openai/gpt-5-mini')).toBe(true);
    expect(usesMaxCompletionTokens('o3')).toBe(true);
    expect(usesMaxCompletionTokens('o4-mini')).toBe(true);
    expect(usesMaxCompletionTokens('gpt-4o')).toBe(false);
    expect(usesMaxCompletionTokens('deepseek-chat')).toBe(false);
  });

  it('builds probe payload with appropriate token limit field', () => {
    expect(buildProbeBody('gpt-5', true)).toEqual({
      model: 'gpt-5',
      messages: [{ role: 'user', content: 'Hi' }],
      stream: false,
      max_completion_tokens: 32,
    });
    expect(buildProbeBody('deepseek-chat', false)).toEqual({
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: 'Hi' }],
      stream: false,
      max_tokens: 16,
    });
  });

  it('matches HTTP 400 token parameter errors only', () => {
    expect(
      isTokenLimitParamError(400, "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead.")
    ).toBe(true);
    expect(isTokenLimitParamError(400, "Unknown parameter: 'max_completion_tokens'")).toBe(true);
    expect(isTokenLimitParamError(401, 'Invalid max_tokens')).toBe(false);
    expect(isTokenLimitParamError(400, 'Invalid model')).toBe(false);
  });
});

describe('maskApiKey', () => {
  it('returns empty string for empty key, dots for short keys, and last 4 chars otherwise', () => {
    expect(maskApiKey('')).toBe('');
    expect(maskApiKey('   ')).toBe('');
    expect(maskApiKey('abc')).toBe('••••');
    expect(maskApiKey('sk-12345678')).toBe('••••5678');
  });
});
