import { isPlainObject } from './compat.js';

const IMAGE_GEN_MODEL_RE =
  /(?:^|\/)(?:dall-e|gpt-image|chatgpt-image|image-generation|imagen(?:-|$|\d)|qwen-image|wanx[^/]*t2i|cogview|flux|stable-diffusion|sdxl|sd3|kolors|seedream|recraft|ideogram|midjourney|grok-(?:\d+-image|imagine-image))(?:$|\/|-|_|:|\.)/i;

const NATIVE_IMAGE_CHAT_RE =
  /(?:^|\/)(?:gemini-[^/]*-image|nano-banana|gpt-4o-image)(?:$|\/|-|_|:|\.)/i;

const NON_CHAT_PREFIX_RE =
  /(?:^|\/)(?:whisper|tts(?:-|$|\d)|sora|veo(?:-|$|\d)|wanx(?!.*t2i)|wan\d+(?:\.\d+)?|cogvideo|ltx-video|mochi(?:-|$)|kling(?:-|$)|seedance|vidu(?:-|$)|hailuo(?:-|$)|minimax-video|grok-imagine-video|cosyvoice|sambert|paraformer|sensevoice|fish-speech|telespeech|indextts|orpheus(?:-|$)|lyria(?:-|$)|suno(?:-|$)|playai-tts|gpt-audio|omni-moderation|text-moderation|llama-guard|llama-prompt-guard|shieldgemma|qwen\d*guard|qwen-guard|aqa$|text-embedding|embedding(?:-|$|\d)|multimodal-embedding|bge(?:-|$)|bce-(?:embedding|reranker)|all-minilm|snowflake-arctic-embed|voyage-(?:\d|large|lite|code|finance|law|multilingual)|(?:e5|gte)-(?:large|base|small|multilingual|rerank)|babbage|davinci|ada(?:-|$)|curie|gpt-3\.5-turbo-instruct|computer-use-preview|codex-mini)/i;

const NON_CHAT_SEGMENT_RE =
  /(?:^|\/|-|_|:)(?:embedding|embeddings|embed|rerank|reranker|transcribe|transcription|tts|ttsd|asr|whisper|moderation|realtime|audio-preview|native-audio|deep-research|t2v|i2v)(?:$|\/|-|_|:|\d)/i;

const NON_CHAT_VOICE_RE = /(?:^|\/)glm-\d+(?:\.\d+)?-voice(?:$|-|:)/i;

const NON_CHAT_META_TYPES = new Set<string>([
  'embedding',
  'embeddings',
  'rerank',
  'reranker',
  'video',
  'text-to-video',
  'image-to-video',
  'video-generation',
  'audio',
  'tts',
  'text-to-speech',
  'asr',
  'speech-to-text',
  'transcription',
  'moderation',
  'music',
]);

export const isImageGenerationModel = (id: unknown): boolean => {
  if (!id || typeof id !== 'string') return false;
  const trimmed = id.trim();
  return Boolean(trimmed) && IMAGE_GEN_MODEL_RE.test(trimmed);
};

export const isNativeImageChatModel = (id: unknown): boolean => {
  if (!id || typeof id !== 'string') return false;
  const trimmed = id.trim();
  return Boolean(trimmed) && NATIVE_IMAGE_CHAT_RE.test(trimmed);
};

export const isNonChatModel = (id: unknown): boolean => {
  if (!id || typeof id !== 'string') return false;
  const trimmed = id.trim();
  if (!trimmed) return false;
  if (isImageGenerationModel(trimmed) || isNativeImageChatModel(trimmed)) return false;
  return (
    NON_CHAT_PREFIX_RE.test(trimmed) ||
    NON_CHAT_SEGMENT_RE.test(trimmed) ||
    NON_CHAT_VOICE_RE.test(trimmed)
  );
};

export const extractModelEntryId = (entry: unknown): string => {
  if (typeof entry === 'string') return entry.trim();
  if (!isPlainObject(entry)) return '';
  if (typeof entry.id === 'string' && entry.id.trim()) return entry.id.trim();
  if (typeof entry.name === 'string' && entry.name.trim()) return entry.name.trim();
  return '';
};

export const isNonChatModelEntry = (entry: unknown): boolean => {
  const id = extractModelEntryId(entry);
  if (!id) return true;
  if (isNonChatModel(id)) return true;
  if (!isPlainObject(entry)) return false;

  for (const key of ['sub_type', 'type', 'task', 'pipeline_tag', 'capability'] as const) {
    const val = entry[key];
    if (typeof val === 'string' && NON_CHAT_META_TYPES.has(val.trim().toLowerCase())) {
      return true;
    }
  }
  if (typeof entry.object === 'string') {
    const obj = entry.object.trim().toLowerCase();
    if (obj !== 'model' && NON_CHAT_META_TYPES.has(obj)) return true;
  }

  if (isPlainObject(entry.architecture) && Array.isArray(entry.architecture.output_modalities)) {
    const outputs = entry.architecture.output_modalities
      .map((m) => String(m ?? '').trim().toLowerCase())
      .filter(Boolean);
    if (outputs.length > 0 && !outputs.includes('text') && !outputs.includes('image')) return true;
  }

  if (Array.isArray(entry.supportedGenerationMethods)) {
    const methods = entry.supportedGenerationMethods
      .map((m) => String(m ?? '').trim())
      .filter(Boolean);
    if (methods.length > 0 && !methods.includes('generateContent')) return true;
  }

  return false;
};

export const filterChatModels = (ids: readonly unknown[] | undefined | null): string[] => {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids || []) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  const chatOnly = unique.filter((id) => !isNonChatModel(id));
  return chatOnly.length > 0 ? chatOnly : unique;
};

export const filterChatModelEntries = (entries: readonly unknown[] | undefined | null): string[] => {
  const allIds: string[] = [];
  const chatIds: string[] = [];
  const seen = new Set<string>();
  for (const entry of entries || []) {
    const id = extractModelEntryId(entry);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    allIds.push(id);
    if (!isNonChatModelEntry(entry)) {
      chatIds.push(id);
    }
  }
  return chatIds.length > 0 ? chatIds : allIds;
};

export const extractChatModelIdsFromPayload = (payload: unknown): string[] => {
  if (Array.isArray(payload)) return filterChatModelEntries(payload);
  if (!isPlainObject(payload)) return [];
  if (Array.isArray(payload.data)) return filterChatModelEntries(payload.data);
  if (Array.isArray(payload.models)) return filterChatModelEntries(payload.models);
  return [];
};
