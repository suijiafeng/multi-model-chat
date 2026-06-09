// 运行错误使用固定消息，避免将原始异常、工具参数或上游凭据带入事件。
const messages = {
  INVALID_STATE: '智能体运行状态转换无效',
  INVALID_INPUT: '智能体任务参数无效',
  CANCELLED: '智能体任务已取消',
  TIMEOUT: '智能体任务执行超时',
  LIMIT_EXCEEDED: '智能体任务已达到运行限制',
  MODEL_ERROR: '智能体调用模型失败',
  TOOL_ERROR: '智能体执行工具失败',
  INTERNAL_ERROR: '智能体运行时发生内部错误',
};

export type AgentErrorCode = keyof typeof messages;

export class AgentError extends Error {
  constructor(readonly code: AgentErrorCode) {
    super(messages[code]);
    this.name = code === 'CANCELLED' ? 'AbortError' : code === 'TIMEOUT' ? 'TimeoutError' : 'AgentError';
  }
}
