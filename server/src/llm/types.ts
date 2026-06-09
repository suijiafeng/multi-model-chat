import type {
  CompatConfig,
  ModelMessage,
  ProviderProtocol,
  SamplingOptions,
  ToolCall,
  ToolOptions,
} from '../../../shared/llmProtocol.js';

export interface ModelClientConfig {
  apiUrl: string;
  apiKey: string;
  protocol?: ProviderProtocol;
  provider?: string;
  compat?: CompatConfig;
}

export type ResolvedModelConfig = ModelClientConfig & { protocol: ProviderProtocol };

export type Capability = 'supported' | 'unsupported' | 'unknown';

export interface ModelCapabilities {
  streaming: Capability;
  tools: Capability;
  parallelTools: Capability;
  reasoning: Capability;
  vision: Capability;
}

/** 每轮独立指定模型和工具，连接信息只保存在服务端客户端实例中。 */
export interface ModelRequest extends ToolOptions {
  model: string;
  messages: readonly ModelMessage[];
  think?: boolean;
  options?: SamplingOptions;
  capabilities?: Partial<ModelCapabilities>;
  signal?: AbortSignal;
}

export type ModelFinishReason = 'stop' | 'length' | 'content_filter' | 'tool_calls';

export interface ModelUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ModelResult {
  text: string;
  reasoning: string;
  toolCalls: ToolCall[];
  usage?: ModelUsage;
  finishReason: ModelFinishReason;
}

/** 仅供服务端跟踪生成进度，参数片段不能作为工具调用执行。 */
export interface ToolCallDelta {
  type: 'tool_call.delta';
  index: number;
  argumentsDelta: string;
}

export type ModelEvent =
  | { type: 'text.delta'; text: string }
  | { type: 'reasoning.delta'; text: string }
  | ToolCallDelta
  | { type: 'tool_call.completed'; call: ToolCall }
  | { type: 'usage'; usage: ModelUsage }
  | { type: 'finish'; reason: ModelFinishReason };
