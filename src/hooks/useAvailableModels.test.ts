import { describe, expect, it } from 'vitest';
import { isMissingRequiredApiKey } from './useAvailableModels';

describe('isMissingRequiredApiKey', () => {
  it('flags official cloud providers without an API key', () => {
    expect(isMissingRequiredApiKey({ apiUrl: 'https://api.openai.com/v1', hasApiKey: false })).toBe(true);
    expect(isMissingRequiredApiKey({ apiUrl: 'https://api.anthropic.com/v1', apiKey: '' })).toBe(true);
    expect(isMissingRequiredApiKey({ apiUrl: 'https://api.deepseek.com/v1' })).toBe(true);
    expect(isMissingRequiredApiKey({ apiUrl: 'https://ark.cn-beijing.volces.com/api/v3' })).toBe(true);
  });

  it('passes when key is saved, explicitly entered, shared, or authType is none', () => {
    expect(isMissingRequiredApiKey({ apiUrl: 'https://api.openai.com/v1', hasApiKey: true })).toBe(false);
    expect(isMissingRequiredApiKey({ apiUrl: 'https://api.openai.com/v1', apiKey: 'sk-123' })).toBe(false);
    expect(isMissingRequiredApiKey({ apiUrl: 'https://api.openai.com/v1', isShared: true })).toBe(false);
    expect(
      isMissingRequiredApiKey({ apiUrl: 'https://api.openai.com/v1', compat: { authType: 'none' } })
    ).toBe(false);
  });

  it('does not flag Ollama, LM Studio, or custom/self-hosted gateways without a key', () => {
    expect(isMissingRequiredApiKey({ apiUrl: 'http://localhost:11434/v1', hasApiKey: false })).toBe(false);
    expect(isMissingRequiredApiKey({ apiUrl: 'http://localhost:1234/v1', hasApiKey: false })).toBe(false);
    expect(isMissingRequiredApiKey({ apiUrl: 'https://my-gateway.internal/v1', hasApiKey: false })).toBe(false);
  });
});
