import type { AgentErrorCode } from '../errors.js';

interface ToolEvent {
  toolCallId: string;
  name: string;
}

/** 仅供服务端观察运行进度。工具事件不携带参数、输出和原始异常。 */
export type AgentEventPayload =
  | { type: 'run.started' }
  | { type: 'run.completed' }
  | { type: 'run.cancelled' }
  | { type: 'run.failed'; code: AgentErrorCode }
  | { type: 'run.limited'; code: AgentErrorCode }
  | { type: 'step.started'; step: number }
  | { type: 'step.completed'; step: number }
  | { type: 'text.delta'; text: string }
  | ({ type: 'tool.started' } & ToolEvent)
  | ({ type: 'tool.completed' } & ToolEvent)
  | ({ type: 'tool.failed' } & ToolEvent);

export type AgentEvent = Readonly<AgentEventPayload & { runId: string; sequence: number }>;
export type AgentEventListener = (event: AgentEvent) => void;
