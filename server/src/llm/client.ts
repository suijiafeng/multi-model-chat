import { normalizeCompat } from '../../../shared/llmProtocol.js';
import { resolveModelCapabilities, resolveModelProtocol } from './capabilities.js';
import { collectModelResult } from './collect.js';
import { getErrorName, ModelStreamError, ModelTransportError } from './errors.js';
import { prepareModelRequest } from './prepare.js';
import { ModelRequestError, rejectsTools } from './requestErrors.js';
import { parseOpenAiStream } from './stream/openai.js';
import { requestModel } from './transport.js';
import type {
  ModelCapabilities,
  ModelClientConfig,
  ModelEvent,
  ModelRequest,
  ModelResult,
  ResolvedModelConfig,
} from './types.js';

/** 一个实例对应一个服务商配置，每次调用独立管理消息、工具和取消信号。 */
export class ModelClient {
  readonly #config: ResolvedModelConfig;

  constructor(config: ModelClientConfig) {
    this.#config = {
      apiUrl: config.apiUrl,
      apiKey: config.apiKey,
      provider: config.provider,
      protocol: resolveModelProtocol(config),
      compat: normalizeCompat(config.compat),
    };
  }

  capabilities(model: string, overrides?: Partial<ModelCapabilities>): ModelCapabilities {
    return resolveModelCapabilities(this.#config.protocol, model, overrides);
  }

  /** 增量事件仅供服务端消费，调用方可通过 signal 或提前退出迭代停止读取。 */
  async *stream(request: ModelRequest): AsyncGenerator<ModelEvent> {
    const { apiUrl, apiKey, protocol, compat } = this.#config;
    const signal = request.signal ?? new AbortController().signal;
    const prepared = prepareModelRequest(this.#config, request);
    let response: Response;
    try {
      response = await requestModel({ apiUrl, apiKey, protocol, compat, signal, body: prepared.body });
    } catch (error) {
      if (signal.aborted) {
        if (getErrorName(signal.reason) === 'TimeoutError') throw new ModelTransportError('TIMEOUT', '模型请求超时');
        throw new ModelTransportError('ABORTED', '模型请求已取消');
      }
      if (prepared.usesTools && rejectsTools(error)) {
        throw new ModelRequestError('UNSUPPORTED_TOOLS', '上游模型不支持工具调用', error.status);
      }
      throw error;
    }

    const events = parseOpenAiStream(response, { tools: prepared.allowed, signal, apiKey });
    for await (const event of events) {
      if (!prepared.allowParallel && event.type === 'tool_call.delta' && event.index !== 0) {
        throw new ModelStreamError('INVALID_TOOL_CALL', '当前请求不允许并行调用工具');
      }
      if (prepared.requireTool && event.type === 'finish' && event.reason === 'stop') {
        throw new ModelStreamError('INVALID_TOOL_CALL', '模型未返回要求的工具调用');
      }
      yield event;
    }
  }

  complete(request: ModelRequest): Promise<ModelResult> {
    return collectModelResult(this.stream(request));
  }
}
