import { describe, it, expect } from 'vitest';
import {
  normalizeOpenAiUrls,
  isImageGenerationModel,
  isNativeImageChatModel,
  isNonChatModel,
  filterChatModels,
  extractChatModelIdsFromPayload,
  pickProbeModel,
  usesMaxCompletionTokens,
  maskApiKey,
} from './modelList';

describe('normalizeOpenAiUrls', () => {
  it('normalizes base URL with and without trailing slash', () => {
    expect(normalizeOpenAiUrls('https://api.openai.com/v1/')).toEqual({
      base: 'https://api.openai.com/v1',
      modelsUrl: 'https://api.openai.com/v1/models',
      chatUrl: 'https://api.openai.com/v1/chat/completions',
      imagesUrl: 'https://api.openai.com/v1/images/generations',
    });
  });

  it('strips trailing /chat/completions or /images/generations when computing endpoints', () => {
    expect(normalizeOpenAiUrls('https://api.example.com/v1/chat/completions/')).toEqual({
      base: 'https://api.example.com/v1',
      modelsUrl: 'https://api.example.com/v1/models',
      chatUrl: 'https://api.example.com/v1/chat/completions',
      imagesUrl: 'https://api.example.com/v1/images/generations',
    });
    expect(normalizeOpenAiUrls('https://api.example.com/v1/images/generations')).toEqual({
      base: 'https://api.example.com/v1',
      modelsUrl: 'https://api.example.com/v1/models',
      chatUrl: 'https://api.example.com/v1/chat/completions',
      imagesUrl: 'https://api.example.com/v1/images/generations',
    });
  });
});

describe('isNonChatModel & filterChatModels', () => {
  it('identifies audio, embedding, moderation, realtime non-chat models while recognizing image-gen models', () => {
    expect(isNonChatModel('whisper-1')).toBe(true);
    expect(isNonChatModel('tts-1-hd')).toBe(true);
    expect(isNonChatModel('text-embedding-3-small')).toBe(true);
    expect(isNonChatModel('omni-moderation-latest')).toBe(true);
    expect(isNonChatModel('gpt-4o-realtime-preview')).toBe(true);
    expect(isNonChatModel('BAAI/bge-m3-reranker')).toBe(true);
    expect(isImageGenerationModel('dall-e-3')).toBe(true);
    expect(isImageGenerationModel('gpt-image-1')).toBe(true);
    expect(isImageGenerationModel('black-forest-labs/FLUX.1-dev')).toBe(true);
    expect(isNativeImageChatModel('google/gemini-2.5-flash-image')).toBe(true);
    expect(isNonChatModel('dall-e-3')).toBe(false);
    expect(isNonChatModel('gpt-5')).toBe(false);
    expect(isNonChatModel('openai/gpt-5-mini')).toBe(false);
  });

  it('dedupes and filters unsupported non-chat models while keeping chat and image-gen models', () => {
    expect(
      filterChatModels([
        'whisper-1',
        'dall-e-3',
        'gpt-5',
        'gpt-5',
        'text-embedding-3-large',
        'gpt-5-mini',
      ])
    ).toEqual(['dall-e-3', 'gpt-5', 'gpt-5-mini']);
  });

  it('falls back to original deduped list when all ids look non-chat', () => {
    expect(filterChatModels(['custom-embed', 'custom-embed'])).toEqual(['custom-embed']);
  });

  it('filters non-chat models across all major API-key vendors without dropping real chat models', () => {
    const rawVendorModels = [
      // OpenAI
      'gpt-4o',
      'gpt-5-mini',
      'o3-mini',
      'gpt-4o-audio-preview',
      'gpt-audio',
      'gpt-image-1',
      'chatgpt-image-latest',
      'gpt-3.5-turbo-instruct',
      'computer-use-preview',
      'codex-mini-latest',
      'o3-deep-research',
      // Anthropic
      'claude-sonnet-4-5',
      'claude-opus-4-1',
      // Gemini
      'models/gemini-2.5-pro',
      'models/gemini-2.5-flash',
      'models/embedding-001',
      'models/gemini-embedding-001',
      'models/imagen-4.0-fast-generate-001',
      'models/veo-3.0-generate-001',
      'models/gemini-2.5-flash-native-audio-preview',
      'models/gemini-2.5-flash-preview-tts',
      'models/lyria-realtime-exp',
      'models/aqa',
      // Qwen / DashScope
      'qwen-max',
      'qwen3-235b-a22b',
      'qwq-32b',
      'wanx2.1-t2i-turbo',
      'wan2.1-i2v-turbo',
      'qwen-image-edit',
      'cosyvoice-v2',
      'paraformer-v2',
      'sensevoice-v1',
      'qwen3-asr-flash',
      'qwen3-tts-flash',
      'multimodal-embedding-v1',
      'gte-rerank-v2',
      // Zhipu GLM
      'glm-4-plus',
      'glm-4.5-air',
      'cogview-4',
      'cogvideox-2',
      'embedding-3',
      'rerank',
      'glm-4-voice',
      'glm-asr',
      // xAI Grok
      'grok-4',
      'grok-3-mini',
      'grok-2-vision-1212',
      'grok-2-image-1212',
      'grok-imagine-video',
      // Moonshot Kimi
      'kimi-k2-thinking',
      'kimi-k2.5',
      'moonshot-v1-128k',
      // SiliconFlow
      'Qwen/Qwen3-32B',
      'Pro/deepseek-ai/DeepSeek-R1',
      'zai-org/GLM-4.5',
      'black-forest-labs/FLUX.1-dev',
      'stabilityai/stable-diffusion-3-5-large',
      'Kwai-Kolors/Kolors',
      'Wan-AI/Wan2.1-T2V-14B',
      'BAAI/bge-m3',
      'BAAI/bge-reranker-v2-m3',
      'Qwen/Qwen3-Embedding-8B',
      'Qwen/Qwen3-Reranker-8B',
      'FunAudioLLM/SenseVoiceSmall',
      'FunAudioLLM/CosyVoice2-0.5B',
      'fishaudio/fish-speech-1.5',
      'IndexTeam/IndexTTS-2',
      'MOSS-TTSD-v0.5',
      // Groq
      'llama-3.3-70b-versatile',
      'qwen/qwen3-32b',
      'openai/gpt-oss-120b',
      'distil-whisper-large-v3-en',
      'playai-tts-arabic',
      'canopylabs/orpheus-v1-english',
      'meta-llama/llama-guard-4-12b',
      'meta-llama/llama-prompt-guard-2-86m',
      // Ollama
      'qwen3:8b',
      'deepseek-r1:14b',
      'nomic-embed-text:latest',
      'mxbai-embed-large:latest',
      'all-minilm:latest',
      'bge-m3:latest',
      'shieldgemma:latest',
    ];

    expect(filterChatModels(rawVendorModels)).toEqual([
      'gpt-4o',
      'gpt-5-mini',
      'o3-mini',
      'gpt-image-1',
      'chatgpt-image-latest',
      'claude-sonnet-4-5',
      'claude-opus-4-1',
      'models/gemini-2.5-pro',
      'models/gemini-2.5-flash',
      'models/imagen-4.0-fast-generate-001',
      'qwen-max',
      'qwen3-235b-a22b',
      'qwq-32b',
      'wanx2.1-t2i-turbo',
      'qwen-image-edit',
      'glm-4-plus',
      'glm-4.5-air',
      'cogview-4',
      'grok-4',
      'grok-3-mini',
      'grok-2-vision-1212',
      'grok-2-image-1212',
      'kimi-k2-thinking',
      'kimi-k2.5',
      'moonshot-v1-128k',
      'Qwen/Qwen3-32B',
      'Pro/deepseek-ai/DeepSeek-R1',
      'zai-org/GLM-4.5',
      'black-forest-labs/FLUX.1-dev',
      'stabilityai/stable-diffusion-3-5-large',
      'Kwai-Kolors/Kolors',
      'llama-3.3-70b-versatile',
      'qwen/qwen3-32b',
      'openai/gpt-oss-120b',
      'qwen3:8b',
      'deepseek-r1:14b',
    ]);
  });

  it('extracts and filters models using upstream metadata and Ollama tags format', () => {
    expect(
      extractChatModelIdsFromPayload({
        data: [
          { id: 'vendor/chat-alpha', architecture: { output_modalities: ['text'] } },
          { id: 'vendor/painter-v1', architecture: { output_modalities: ['image'] } },
          { id: 'vendor/vector-v1', sub_type: 'embedding' },
          { id: 'vendor/rank-v1', type: 'reranker' },
        ],
      })
    ).toEqual(['vendor/chat-alpha', 'vendor/painter-v1']);

    expect(
      extractChatModelIdsFromPayload({
        models: [{ name: 'qwen3:8b' }, { name: 'nomic-embed-text:latest' }],
      })
    ).toEqual(['qwen3:8b']);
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

    expect(
      pickProbeModel({
        selectedModel: 'dall-e-3',
        enabledModels: ['dall-e-3', 'gpt-5-mini'],
      })
    ).toBe('gpt-5-mini');

    expect(
      pickProbeModel({
        selectedModel: 'dall-e-3',
        enabledModels: ['dall-e-3'],
      })
    ).toBe('dall-e-3');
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

describe('usesMaxCompletionTokens', () => {
  it('detects OpenAI reasoning and GPT-5+ models', () => {
    expect(usesMaxCompletionTokens('gpt-5')).toBe(true);
    expect(usesMaxCompletionTokens('openai/gpt-5-mini')).toBe(true);
    expect(usesMaxCompletionTokens('o3')).toBe(true);
    expect(usesMaxCompletionTokens('o4-mini')).toBe(true);
    expect(usesMaxCompletionTokens('gpt-4o')).toBe(false);
    expect(usesMaxCompletionTokens('deepseek-chat')).toBe(false);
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
