import type { ProtocolMessage } from './types.js';

export interface ToolDefinition {
  name: string;
  description: string;
  /** 参数使用以对象为根的 JSON Schema。 */
  parameters: { type: 'object'; [keyword: string]: unknown };
}

export interface ToolCall {
  id: string;
  name: string;
  /** 流式分片合并并解析完成后的参数。 */
  arguments: Record<string, unknown>;
}

export interface ToolResult {
  toolCallId: string;
  content: string;
  isError?: boolean;
}

export type ToolChoice = 'auto' | 'none' | 'required' | { name: string };

export interface ToolOptions {
  tools?: readonly ToolDefinition[];
  toolChoice?: ToolChoice;
  parallelToolCalls?: boolean;
}

export type ModelMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: ProtocolMessage['content'] }
  | { role: 'assistant'; content: string; toolCalls?: never }
  | { role: 'assistant'; content?: string | null; toolCalls: readonly ToolCall[] }
  | ({ role: 'tool' } & ToolResult);
