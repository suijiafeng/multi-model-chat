export const ANTHROPIC_VERSION = '2023-06-01';

export type ReasoningEffort = 'low' | 'medium' | 'high';

export const THINK_BUDGET_BY_EFFORT: Record<ReasoningEffort, number> = {
  low: 2048,
  medium: 4096,
  high: 8192,
};

export const VALID_THINKING_FORMATS = [
  'auto',
  'none',
  'reasoning_effort',
  'reasoning_effort_with_none',
  'thinking_budget',
  'thinking_toggle',
  'enable_thinking',
  'ollama_think',
] as const;

export type ThinkingFormat = (typeof VALID_THINKING_FORMATS)[number];
export type EffectiveThinkingFormat = Exclude<ThinkingFormat, 'auto'>;

export const VALID_TOKEN_LIMIT_PARAMS = ['auto', 'max_tokens', 'max_completion_tokens'] as const;
export type TokenLimitParam = (typeof VALID_TOKEN_LIMIT_PARAMS)[number];
export type EffectiveTokenLimitParam = Exclude<TokenLimitParam, 'auto'>;

export const VALID_AUTH_TYPES = [
  'auto',
  'bearer',
  'x-api-key',
  'api-key',
  'x-goog-api-key',
  'custom',
  'none',
] as const;

export type AuthType = (typeof VALID_AUTH_TYPES)[number];
export type EffectiveAuthType = Exclude<AuthType, 'auto'>;

export type ProviderProtocol = 'openai' | 'anthropic' | 'ollama';

export interface CompatConfig {
  thinkingFormat?: EffectiveThinkingFormat;
  tokenLimitParam?: EffectiveTokenLimitParam;
  streamUsage?: boolean;
  authType?: EffectiveAuthType;
  authHeader?: string;
  extraHeaders?: Record<string, string>;
}

export interface RawCompatInput {
  thinkingFormat?: unknown;
  tokenLimitParam?: unknown;
  streamUsage?: unknown;
  authType?: unknown;
  authHeader?: unknown;
  extraHeaders?: unknown;
}

export interface TextContentPart {
  type: 'text';
  text: string;
}

export interface ImageUrlContentPart {
  type: 'image_url';
  image_url: { url: string };
}

export type OpenAiContentPart = TextContentPart | ImageUrlContentPart;

export interface ProtocolMessage {
  role: string;
  content: string | OpenAiContentPart[];
}

export interface AnthropicTextBlock {
  type: 'text';
  text: string;
}

export interface AnthropicImageBlock {
  type: 'image';
  source:
    | { type: 'base64'; media_type: string; data: string }
    | { type: 'url'; url: string };
}

export type AnthropicContentBlock = AnthropicTextBlock | AnthropicImageBlock | OpenAiContentPart;

export interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string | AnthropicContentBlock[];
}

export interface OllamaMessage {
  role: string;
  content: string;
  images?: string[];
}

export interface SamplingOptions {
  temperature?: number | null;
  topP?: number | null;
  maxTokens?: number | null;
  reasoningEffort?: ReasoningEffort | string;
}

export interface DialectContext {
  apiUrl: string;
  provider: string;
  apiFormat: string;
  protocol: ProviderProtocol;
  model: string;
}

export interface ProviderDialect {
  id: string;
  match: (ctx: DialectContext) => boolean;
  thinkingFormat: EffectiveThinkingFormat | ((ctx: DialectContext) => EffectiveThinkingFormat);
  streamUsage: boolean;
  tokenLimitParam?: EffectiveTokenLimitParam;
}

export interface ResolvedDialect {
  id: string;
  protocol: ProviderProtocol;
  thinkingFormat: EffectiveThinkingFormat;
  tokenLimitParam: EffectiveTokenLimitParam;
  streamUsage: boolean;
}

export interface RequestAdaptationResult {
  body: Record<string, unknown>;
  changed: true;
  action: string;
}

export interface AdaptiveRetryParams {
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  signal?: AbortSignal;
  protocol?: ProviderProtocol;
  readError: (response: Response) => Promise<string>;
  maxRetries?: number;
}

export interface AdaptiveRetryResult {
  response: Response | null;
  errorDetail: string;
  body: Record<string, unknown>;
}
