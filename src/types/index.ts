import type {
  CompatConfig,
  OpenAiContentPart,
  ProviderProtocol,
  ReasoningEffort,
} from '../../shared/llmProtocol';

export type { CompatConfig, OpenAiContentPart, ProviderProtocol, ReasoningEffort };

export type ProviderMode = 'demo' | 'custom' | 'backend';
export type ProfileProviderType = 'custom' | 'ollama' | 'anthropic' | '';
export type ApiFormat = 'anthropic' | '';

export interface UserProfile {
  id?: string;
  name: string;
  email: string;
  profile_image_url?: string;
}

export interface StoredSessionUser extends UserProfile {
  id: string;
}

export interface ImageAttachment {
  name: string;
  dataUrl: string;
}

export interface FileAttachment {
  name: string;
  size: number;
  kind: 'pdf' | 'text';
  textContent: string;
  truncated: boolean;
}

export interface TokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  estimated?: boolean;
  durationMs?: number;
}

export interface MessageVersionSnapshot {
  text: string;
  reasoning: string;
  thinkingMs: number | null;
  model: string;
  errorMessage: string;
  isError: boolean;
  interrupted: boolean;
  usage: TokenUsage | null;
}

export interface ChatMessage {
  id: string;
  sessionId?: string;
  isUser: boolean;
  text: string;
  timestamp?: string;
  model?: string;
  reasoning?: string;
  thinkingMs?: number | null;
  errorMessage?: string;
  isError?: boolean;
  interrupted?: boolean;
  undecryptable?: boolean;
  images?: ImageAttachment[];
  attachments?: FileAttachment[];
  usage?: TokenUsage | null;
  versions?: MessageVersionSnapshot[];
  activeVersionIndex?: number;
}

export interface ChatSession {
  id: string;
  title: string;
  model?: string;
  pinned?: boolean;
  systemPrompt?: string;
  contextSummary?: string;
  compressedUntilId?: string;
  compressedCount?: number;
  contextRevision?: number;
  createdAt?: string;
  updatedAt?: string;
  userId?: string | null;
  matchSnippet?: string;
  titleEnc?: string;
  systemPromptEnc?: string;
  contextSummaryEnc?: string;
}

export interface CompressionState {
  contextSummary: string;
  compressedUntilId: string;
  compressedCount: number;
}

export interface LlmProfile {
  id: string;
  name: string;
  provider?: ProfileProviderType;
  apiFormat?: ApiFormat;
  compat: CompatConfig;
  apiUrl: string;
  apiKey: string;
  apiKeyMask?: string;
  hasApiKey?: boolean;
  apiKeyLoaded?: boolean;
  clearApiKey?: boolean;
  preserveApiKey?: boolean;
  models: string[];
  enabledModels: string[];
  model: string;
  isActive?: boolean;
}

export interface LlmConfig {
  provider: string;
  profiles: LlmProfile[];
  activeProfileId: string;
  apiUrl: string;
  apiKey: string;
  model: string;
  models: string[];
  contextTokens: number;
  autoCompress: boolean;
  compressThreshold: number;
  think: boolean;
  temperature: number | null;
  topP: number | null;
  maxTokens: number | null;
  reasoningEffort: ReasoningEffort;
  backendActiveProfileId: string;
  currentModel: string;
}

export interface ConversationMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | OpenAiContentPart[];
}

export interface ChatTarget {
  providerName: ProviderMode;
  profileId: string;
  model: string;
}

export interface StreamChunkMeta {
  isReasoning?: boolean;
  isError?: boolean;
  usage?: TokenUsage;
}

export type StreamCallback = (chunk: string, meta?: StreamChunkMeta) => void;

export interface ParsedStreamChunk {
  content: string;
  meta?: StreamChunkMeta;
}

export interface ProviderCompleteParams {
  messages: ConversationMessage[];
  model?: string;
  stream?: boolean;
  think?: boolean;
  options?: {
    temperature?: number | null;
    topP?: number | null;
    maxTokens?: number | null;
    reasoningEffort?: ReasoningEffort | string;
  };
  providerName?: ProviderMode;
  profileId?: string;
  session_id?: string | null;
  chat_id?: string | null;
  id?: string;
}

export type ArtifactKind = 'html' | 'svg' | 'markdown' | 'mermaid' | 'code';

export interface ArtifactItem {
  id: string;
  messageId: string;
  blockIndex: number;
  lang: string;
  kind: ArtifactKind;
  meta: string;
  code: string;
  lineCount: number;
  title: string;
  isComplete: boolean;
  collapsed: boolean;
}

export interface BackupMessage {
  id: string;
  isUser: boolean;
  text: string;
  reasoning?: string;
  thinkingMs?: number;
  model?: string;
  errorMessage?: string;
  isError?: boolean;
  interrupted?: boolean;
  images?: ImageAttachment[];
  attachments?: FileAttachment[];
  usage?: TokenUsage;
  versions?: MessageVersionSnapshot[];
  activeVersionIndex?: number;
  timestamp?: string;
}

export interface BackupSession {
  id: string;
  title: string;
  model: string;
  pinned: boolean;
  systemPrompt: string;
  contextSummary?: string;
  compressedUntilId?: string;
  compressedCount?: number;
  createdAt: string;
  updatedAt: string;
  messages: BackupMessage[];
}

export interface ContextTrimStats {
  messages: ConversationMessage[];
  totalTokens: number;
  keptTokens: number;
  droppedCount: number;
  budget: number;
  ratio: number;
}

export interface ContextWithSummaryStats extends ContextTrimStats {
  rawTotalTokens: number;
  summaryTokens: number;
  compressedCount: number;
  savedTokens: number;
  isCompressed: boolean;
  boundaryMissing: boolean;
}

export interface CompressionSlice {
  hasCompressible: boolean;
  toCompress: ChatMessage[];
  recentMessages: ChatMessage[];
  alreadyCompressedCount: number;
  boundaryMessageId: string;
  nextCompressedCount: number;
  boundaryMissing: boolean;
}

// ──────────────────────────────────────────────
// Handwritten runtime type guards (no schema libs)
// ──────────────────────────────────────────────

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export const isStoredSessionUser = (value: unknown): value is StoredSessionUser =>
  isRecord(value) &&
  typeof value.id === 'string' &&
  value.id.length > 0 &&
  typeof value.name === 'string' &&
  typeof value.email === 'string';

export const isStoredAuthSessionLike = (value: unknown): value is { id: string } =>
  isRecord(value) && typeof value.id === 'string' && value.id.length > 0;

export const isProviderMode = (value: unknown): value is ProviderMode =>
  value === 'demo' || value === 'custom' || value === 'backend';

export const isStoredProfileLike = (value: unknown): value is Record<string, unknown> & { apiUrl: string } =>
  isRecord(value) && typeof value.apiUrl === 'string';

export const isArtifactKind = (value: unknown): value is ArtifactKind =>
  value === 'html' || value === 'svg' || value === 'markdown' || value === 'mermaid' || value === 'code';

export const isErrorWithResponseStatus = (
  value: unknown
): value is { response?: { status?: number; data?: { message?: string; code?: string } }; message?: string; status?: number } =>
  isRecord(value);

export const getErrorMessage = (error: unknown, fallback = ''): string => {
  if (error instanceof Error) return error.message || fallback;
  if (typeof error === 'string') return error || fallback;
  if (isRecord(error) && typeof error.message === 'string') return error.message || fallback;
  return fallback;
};

export const getErrorStatus = (error: unknown): number | undefined => {
  if (!isRecord(error)) return undefined;
  if (typeof error.status === 'number') return error.status;
  if (isRecord(error.response) && typeof error.response.status === 'number') {
    return error.response.status;
  }
  return undefined;
};
