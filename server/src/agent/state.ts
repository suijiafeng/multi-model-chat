import { AgentError } from './errors.js';
import type { AgentStatus, AgentTerminalStatus } from './types.js';

// 工具执行后必须回到模型，由模型生成最终回答。
const transitions: Record<AgentStatus, readonly AgentStatus[]> = {
  idle: ['running', 'cancelled', 'limited'],
  running: ['calling_model', 'completed', 'cancelled', 'failed', 'limited'],
  calling_model: ['executing_tool', 'completed', 'cancelled', 'failed', 'limited'],
  executing_tool: ['calling_model', 'cancelled', 'failed', 'limited'],
  completed: [],
  cancelled: [],
  failed: [],
  limited: [],
};

export function isTerminal(status: AgentStatus): status is AgentTerminalStatus {
  return transitions[status].length === 0;
}

export function assertTransition(from: AgentStatus, to: AgentStatus): void {
  if (!transitions[from].includes(to)) throw new AgentError('INVALID_STATE');
}
