import type { Response } from 'express';
import {
  buildAnthropicMessagesBody,
  buildImageGenerationBody,
  buildOllamaChatBody,
  buildOpenAiChatBody,
  buildProtocolProbeBody,
  extractChatModelIdsFromPayload,
  extractGeneratedImages,
  extractLastUserPrompt,
  isAnthropicUpstream,
  isImageGenerationModel,
  isOllamaNativeUpstream,
  normalizeCompat,
  redactSecrets,
  type CompatConfig,
  type ProtocolMessage,
  type ProviderProtocol,
  type SamplingOptions,
} from '../../../shared/llmProtocol.js';
import { getErrorMessage, getErrorName, ModelHttpError } from '../llm/errors.js';
import { requestModel, requestModelList } from '../llm/transport.js';
import type { LlmProfileRecord } from '../types.js';
import { UpstreamUrlError } from '../upstreamUrl.js';
import { forwardStream } from './llmStream.js';

const resolveProtocol = (apiUrl: string, provider: string): ProviderProtocol => {
  if (isAnthropicUpstream(apiUrl, provider)) return 'anthropic';
  if (isOllamaNativeUpstream(apiUrl, provider)) return 'ollama';
  return 'openai';
};

export const sendUpstreamError = (
  res: Response,
  { status, message: detail }: ModelHttpError,
  label = '上游返回错误'
): void => {
  // 站内 401 会使浏览器退出登录，上游鉴权失败须单独标识。
  if (status === 401) {
    res.status(502).json({
      code: 'UPSTREAM_AUTH_FAILED',
      upstreamStatus: status,
      message: `模型服务鉴权失败，请检查 API Key（上游 HTTP 401）：${detail}`,
    });
    return;
  }
  res.status(status >= 400 ? status : 502).json({ message: `${label} (${status}): ${detail}` });
};

const sendLookupError = (res: Response, error: unknown, apiKey: string, operation: 'list' | 'probe'): void => {
  if (error instanceof ModelHttpError) {
    sendUpstreamError(res, error, operation === 'probe' ? '模型调用失败' : undefined);
    return;
  }
  if (error instanceof UpstreamUrlError) {
    res.status(400).json({ message: error.message });
    return;
  }
  const label = operation === 'list' ? '无法获取模型列表' : '模型调用失败';
  const msg = getErrorName(error) === 'TimeoutError' ? '连接超时' : redactSecrets(getErrorMessage(error), apiKey);
  res.status(502).json({ message: `${label}：${msg}` });
};

export const fetchUpstreamModels = async (
  apiUrl: string,
  apiKey: string,
  res: Response,
  provider = '',
  compat: CompatConfig = {}
): Promise<void> => {
  try {
    const upstream = await requestModelList({
      apiUrl,
      apiKey,
      protocol: resolveProtocol(apiUrl, provider),
      compat,
      signal: AbortSignal.timeout(10000),
    });
    const data: unknown = await upstream.json();
    const ids = extractChatModelIdsFromPayload(data);
    res.json({ data: ids.map((id) => ({ id })) });
  } catch (error) {
    sendLookupError(res, error, apiKey, 'list');
  }
};

export const probeUpstreamModel = async (
  {
    apiUrl,
    apiKey,
    model,
    provider,
    compat = {},
  }: { apiUrl: string; apiKey: string; model: string; provider: string; compat?: CompatConfig },
  res: Response
): Promise<void> => {
  const protocol = resolveProtocol(apiUrl, provider);
  const body = buildProtocolProbeBody({ protocol, apiUrl, provider, model, compat });
  const startedAt = Date.now();
  try {
    const upstream = await requestModel({
      apiUrl, apiKey, protocol, compat, body,
      signal: AbortSignal.timeout(30000),
    });
    await upstream.json();
    res.json({ modelOk: true, elapsedMs: Date.now() - startedAt });
  } catch (error) {
    sendLookupError(res, error, apiKey, 'probe');
  }
};

interface ProxyContext {
  config: LlmProfileRecord;
  apiKey: string;
  messages: ProtocolMessage[];
  model: string;
  think: boolean;
  options: SamplingOptions;
  signal: AbortSignal;
  res: Response;
}

export async function proxyChat(context: ProxyContext): Promise<void> {
  const { config, apiKey, messages, model, think, options, signal, res } = context;
  const { api_url: apiUrl, provider } = config;
  const protocol = resolveProtocol(apiUrl, provider);
  if (protocol === 'openai' && isImageGenerationModel(model.trim() || config.model)) {
    return proxyImageGeneration(context);
  }

  const compat = normalizeCompat(config.compat);
  const params = { model: model || config.model, messages, stream: true, think, options };
  const body = protocol === 'anthropic'
    ? buildAnthropicMessagesBody({ ...params, apiUrl, compat })
    : protocol === 'ollama'
    ? buildOllamaChatBody(params)
    : buildOpenAiChatBody({ ...params, apiUrl, provider, compat });

  const upstream = await requestModel({ apiUrl, apiKey, protocol, compat, body, signal });
  await forwardStream(upstream, res, apiKey, protocol);
}

async function proxyImageGeneration({ config, apiKey, messages, model, signal, res }: ProxyContext): Promise<void> {
  const prompt = extractLastUserPrompt(messages);
  if (!prompt) {
    res.status(400).json({ message: '请输入画面描述后再生成图片' });
    return;
  }
  const upstream = await requestModel({
    apiUrl: config.api_url,
    protocol: 'openai',
    endpoint: 'images',
    apiKey,
    compat: config.compat,
    body: buildImageGenerationBody({ model: model || config.model, prompt }),
    signal,
  });
  const payload: unknown = await upstream.json();
  const { images, revisedPrompt } = extractGeneratedImages(payload);
  if (images.length === 0) {
    throw new ModelHttpError(502, '上游未返回图片数据');
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const frame = {
    choices: [
      {
        index: 0,
        delta: {
          ...(revisedPrompt ? { content: revisedPrompt } : {}),
          images: images.map((img) => ({ type: 'image_url', image_url: { url: img.url } })),
        },
        finish_reason: 'stop',
      },
    ],
  };
  res.write(`data: ${JSON.stringify(frame)}\n\n`);
  res.end('data: [DONE]\n\n');
}
