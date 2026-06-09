import {
  isAnthropicUpstream,
  isImageGenerationModel,
  isNativeImageChatModel,
  isNonChatModel,
  isOllamaNativeUpstream,
  type ProviderProtocol,
} from '../../../shared/llmProtocol.js';
import type { ModelCapabilities, ModelClientConfig } from './types.js';

export function resolveModelProtocol({ protocol, apiUrl, provider }: ModelClientConfig): ProviderProtocol {
  if (protocol) return protocol;
  if (isAnthropicUpstream(apiUrl, provider)) return 'anthropic';
  if (isOllamaNativeUpstream(apiUrl, provider)) return 'ollama';
  return 'openai';
}

/** 描述当前 Model Client 可用的能力，不影响普通聊天的协议或模型选择。 */
export function resolveModelCapabilities(
  protocol: ProviderProtocol,
  model: string,
  overrides: Partial<ModelCapabilities> = {}
): ModelCapabilities {
  if (
    protocol !== 'openai' ||
    !model.trim() ||
    isNonChatModel(model) ||
    isImageGenerationModel(model) ||
    isNativeImageChatModel(model)
  ) {
    return {
      streaming: 'unsupported',
      tools: 'unsupported',
      parallelTools: 'unsupported',
      reasoning: 'unsupported',
      vision: 'unsupported',
    };
  }

  const tools = overrides.tools ?? 'unknown';
  return {
    streaming: overrides.streaming ?? 'supported',
    tools,
    parallelTools: tools === 'unsupported' ? 'unsupported' : overrides.parallelTools ?? 'unknown',
    reasoning: overrides.reasoning ?? 'unknown',
    vision: overrides.vision ?? 'unknown',
  };
}
