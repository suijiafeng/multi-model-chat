import { ModelHttpError } from './errors.js';

type RequestErrorCode = 'INVALID_REQUEST' | 'UNSUPPORTED_MODEL' | 'UNSUPPORTED_TOOLS';

export class ModelRequestError extends Error {
  constructor(readonly code: RequestErrorCode, detail: string, readonly status?: number) {
    super(detail);
    this.name = 'ModelRequestError';
  }
}

/** 仅在上游明确拒绝工具能力时转换错误，保留参数校验错误与鉴权错误的原始分类。 */
export function rejectsTools(error: unknown): error is ModelHttpError {
  if (!(error instanceof ModelHttpError) || ![400, 422].includes(error.status)) return false;
  const message = error.message.toLowerCase().replace(/['"`]/g, '');
  return (
    /\b(?:tools|tool calling|tool use|function calling) (?:is |are )?(?:not supported|unsupported)\b/.test(message) ||
    /\b(?:does not support|unsupported|unknown|unrecognized) (?:parameter:? |field:? )?(?:tools|tool calling|tool use|function calling)\b/.test(message) ||
    /不支持(?:使用)?(?:工具调用|函数调用|tools)/i.test(message)
  );
}
