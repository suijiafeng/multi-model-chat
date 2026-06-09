import type { ModelMessage } from '../../../shared/llmProtocol.js';
import type { AgentErrorCode } from './errors.js';
import type { AgentEventListener, AgentEventPayload } from './events/types.js';

export interface AgentRunOptions {
  model: string;
  messages: readonly ModelMessage[];
  signal?: AbortSignal;
  onEvent?: AgentEventListener;
}

export type AgentLimitCode = 'TIMEOUT' | 'LIMIT_EXCEEDED';
export type AgentFailureCode = Exclude<AgentErrorCode, AgentLimitCode | 'CANCELLED'>;

export type AgentOutcome =
  | { status: 'completed'; text: string }
  | { status: 'cancelled'; code: 'CANCELLED' }
  | { status: 'limited'; code: AgentLimitCode }
  | { status: 'failed'; code: AgentFailureCode };

export type AgentRunResult = Readonly<{ runId: string } & AgentOutcome>;
export type AgentTerminalStatus = AgentOutcome['status'];
export type AgentPhase = 'calling_model' | 'executing_tool';
export type AgentStatus = 'idle' | 'running' | AgentPhase | AgentTerminalStatus;

/** 调度器只能报告步骤进度，任务的开始与结束由上下文统一发布。 */
export type AgentProgress = Exclude<AgentEventPayload, { type: `run.${string}` }>;
