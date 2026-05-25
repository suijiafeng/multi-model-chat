import { describe, expect, it } from 'vitest';
import { resolveSummaryTarget } from './summaryTarget';
import type { ModelGroup } from '../hooks/useAvailableModels';

describe('resolveSummaryTarget', () => {
  const groups: ModelGroup[] = [
    {
      id: 'openai',
      name: 'OpenAI',
      model: 'gpt-5-mini',
      displayModels: ['dall-e-3', 'gpt-5-mini'],
    },
    {
      id: 'deepseek',
      name: 'DeepSeek',
      model: 'deepseek-chat',
      displayModels: ['deepseek-chat'],
    },
  ];

  it('keeps current chat-capable model untouched', () => {
    const res = resolveSummaryTarget({
      currentTarget: { providerName: 'backend', profileId: 'deepseek', model: 'deepseek-chat' },
      usableGroups: groups,
      flatModels: null,
    });
    expect(res).toEqual({
      target: { providerName: 'backend', profileId: 'deepseek', model: 'deepseek-chat' },
      useLocal: false,
    });
  });

  it('prefers another chat model from the same provider when active model is image-gen', () => {
    const res = resolveSummaryTarget({
      currentTarget: { providerName: 'backend', profileId: 'openai', model: 'dall-e-3' },
      usableGroups: groups,
      flatModels: null,
    });
    expect(res).toEqual({
      target: { providerName: 'backend', profileId: 'openai', model: 'gpt-5-mini' },
      useLocal: false,
    });
  });

  it('falls back across providers when current provider only has image-gen models', () => {
    const imageOnlyFirst: ModelGroup[] = [
      { id: 'img', name: 'Flux', model: 'FLUX.1-dev', displayModels: ['FLUX.1-dev'] },
      { id: 'deepseek', name: 'DeepSeek', model: 'deepseek-chat', displayModels: ['deepseek-chat'] },
    ];
    const res = resolveSummaryTarget({
      currentTarget: { providerName: 'backend', profileId: 'img', model: 'FLUX.1-dev' },
      usableGroups: imageOnlyFirst,
      flatModels: null,
    });
    expect(res).toEqual({
      target: { providerName: 'backend', profileId: 'deepseek', model: 'deepseek-chat' },
      useLocal: false,
    });
  });

  it('falls back to local extractive summarization when only image-gen models exist', () => {
    const res = resolveSummaryTarget({
      currentTarget: { providerName: 'custom', profileId: 'img', model: 'dall-e-3' },
      usableGroups: [{ id: 'img', name: 'OpenAI', displayModels: ['dall-e-3'] }],
      flatModels: null,
    });
    expect(res.useLocal).toBe(true);
  });
});
