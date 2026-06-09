import { buildOpenAiToolChatBody } from '../../../shared/llmProtocol.js';
import { resolveModelCapabilities } from './capabilities.js';
import { ModelRequestError } from './requestErrors.js';
import type { ModelRequest, ResolvedModelConfig } from './types.js';

/** 请求体只传递模型参数。密钥、取消信号和能力配置不进入消息或上游 JSON。 */
export function prepareModelRequest(config: ResolvedModelConfig, request: ModelRequest) {
  const { protocol, apiUrl, provider, compat } = config;
  const { messages, think, options, tools = [], toolChoice, parallelToolCalls } = request;
  const model = request.model.trim();
  if (!model || !messages.length) {
    throw new ModelRequestError('INVALID_REQUEST', '模型名称和对话消息不能为空');
  }

  const caps = resolveModelCapabilities(protocol, model, request.capabilities);
  if (caps.streaming === 'unsupported') {
    throw new ModelRequestError('UNSUPPORTED_MODEL', '当前客户端不支持该协议或模型的流式对话');
  }
  if (think && caps.reasoning === 'unsupported') {
    throw new ModelRequestError('UNSUPPORTED_MODEL', '当前模型不支持思考模式');
  }
  const hasImage = messages.some(
    ({ content }) => Array.isArray(content) && content.some((part) => part.type === 'image_url')
  );
  if (caps.vision === 'unsupported' && hasImage) {
    throw new ModelRequestError('UNSUPPORTED_MODEL', '当前模型不支持图片输入');
  }

  const usesTools = tools.length > 0 || messages.some((message) =>
    message.role === 'tool' || (message.role === 'assistant' && message.toolCalls !== undefined)
  );
  if (usesTools && caps.tools === 'unsupported') {
    throw new ModelRequestError('UNSUPPORTED_TOOLS', '当前模型不支持工具调用');
  }
  if (tools.length && parallelToolCalls && caps.parallelTools === 'unsupported') {
    throw new ModelRequestError('UNSUPPORTED_TOOLS', '当前模型不支持并行工具调用');
  }

  let body: Record<string, unknown>;
  try {
    body = buildOpenAiToolChatBody({
      apiUrl, provider, compat, model, messages, think, options, stream: true,
      tools, toolChoice, parallelToolCalls,
    });
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new ModelRequestError('INVALID_REQUEST', error.message);
  }
  // 限定本轮可接收的工具，防止兼容网关忽略 tool_choice。
  const allowed = tools
    .filter(({ name }) => typeof toolChoice === 'object' ? name === toolChoice.name : toolChoice !== 'none')
    .map((tool) => ({ ...tool }));
  return {
    body,
    usesTools,
    allowed,
    requireTool: toolChoice === 'required' || typeof toolChoice === 'object',
    allowParallel: parallelToolCalls !== false && caps.parallelTools !== 'unsupported',
  };
}
