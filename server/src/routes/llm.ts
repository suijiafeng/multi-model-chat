import { Router, type Request, type Response } from 'express';
import {
  getLlmProfiles,
  getLlmProfileById,
  getActiveLlmProfile,
  replaceLlmProfiles,
} from '../db.js';
import { encrypt, decrypt } from '../crypto.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { safeFetch, parseUpstreamUrl, UpstreamUrlError } from '../upstreamUrl.js';
import {
  buildAnthropicMessagesBody,
  buildOpenAiChatBody,
  buildProtocolProbeBody,
  buildProviderHeaders,
  fetchJsonWithAdaptiveRetry,
  isAnthropicUpstream,
  isOllamaNativeUpstream,
  maskApiKey,
  normalizeAnthropicUrls,
  normalizeCompat,
  normalizeOllamaChatUrl,
  normalizeOpenAiUrls,
  redactSecrets,
  toOllamaMessage,
  type CompatConfig,
  type ProtocolMessage,
  type ProviderProtocol,
  type SamplingOptions,
} from '../../../shared/llmProtocol.js';
import {
  isRecord,
  isServerProviderType,
  type LlmProfileRecord,
  type PreparedLlmProfile,
} from '../types.js';

const router = Router();
router.use(requireAuth);

const chatRateLimiter = createRateLimiter({
  windowMs: Number(process.env.LLM_RATE_WINDOW_MS) || 60 * 1000,
  max: Number(process.env.LLM_RATE_MAX) || 30,
  keyFn: (req) => req.session.userId || 'unknown',
  message: '模型请求过于频繁',
});

const readUpstreamError = async (upstream: globalThis.Response, apiKey = ''): Promise<string> => {
  const raw = await upstream.text().catch(() => '');
  let detail = raw;
  try {
    const json: unknown = JSON.parse(raw);
    if (isRecord(json)) {
      const nestedError = isRecord(json.error) ? json.error.message : undefined;
      if (typeof nestedError === 'string') detail = nestedError;
      else if (typeof json.message === 'string') detail = json.message;
    }
  } catch {
    detail = raw;
  }
  return redactSecrets(detail, apiKey);
};

const sendUpstreamError = (
  res: Response,
  status: number,
  detail: string,
  label = '上游返回错误'
): void => {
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

const isSameOrigin = (urlA: unknown, urlB: unknown): boolean => {
  try {
    return new URL(String(urlA || '')).origin === new URL(String(urlB || '')).origin;
  } catch {
    return false;
  }
};

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error ?? '');

const getErrorName = (error: unknown): string => (error instanceof Error ? error.name : '');

const toSamplingOptions = (raw: unknown): SamplingOptions => {
  if (!isRecord(raw)) return {};
  return {
    temperature: typeof raw.temperature === 'number' ? raw.temperature : null,
    topP: typeof raw.topP === 'number' ? raw.topP : null,
    maxTokens: typeof raw.maxTokens === 'number' ? raw.maxTokens : null,
    reasoningEffort: typeof raw.reasoningEffort === 'string' ? raw.reasoningEffort : undefined,
  };
};

const isProtocolMessage = (value: unknown): value is ProtocolMessage =>
  isRecord(value) &&
  typeof value.role === 'string' &&
  (typeof value.content === 'string' || Array.isArray(value.content));

router.get('/profiles', (req: Request, res: Response) => {
  const rows = getLlmProfiles(req.session.userId!);
  if (rows.length === 0) {
    res.json({ profiles: [], activeProfileId: '' });
    return;
  }
  const profiles = rows.map((p) => {
    const plain = decrypt(p.api_key_encrypted || '');
    return {
      id: p.id,
      name: p.name,
      provider: p.provider,
      apiUrl: p.api_url,
      hasApiKey: Boolean(p.api_key_encrypted),
      apiKeyMask: maskApiKey(plain),
      models: p.models,
      enabledModels: p.enabledModels,
      model: p.model,
      compat: normalizeCompat(p.compat),
      isActive: p.isActive,
    };
  });
  const active = profiles.find((p) => p.isActive) || profiles[0];
  res.json({ profiles, activeProfileId: active?.id || '' });
});

router.put('/profiles', (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const { profiles = [], activeProfileId = '' } = body;
  if (!Array.isArray(profiles)) {
    res.status(400).json({ message: 'profiles 必须是数组' });
    return;
  }

  const existingById = new Map(getLlmProfiles(req.session.userId!).map((p) => [p.id, p]));
  const seenIds = new Set<string>();
  const validInput = profiles.filter(
    (p): p is Record<string, unknown> => isRecord(p) && typeof p.apiUrl === 'string' && Boolean(p.apiUrl.trim())
  );
  const prepared: PreparedLlmProfile[] = [];

  for (const p of validInput) {
    let normalizedUrl: string;
    try {
      normalizedUrl = parseUpstreamUrl(p.apiUrl).toString();
    } catch (error) {
      if (error instanceof UpstreamUrlError) {
        res.status(400).json({ message: error.message });
        return;
      }
      throw error;
    }

    const rawId =
      typeof p.id === 'string'
        ? p.id.trim()
        : typeof p.id === 'number' && Number.isFinite(p.id)
        ? String(p.id)
        : '';
    const id = rawId || `profile-${prepared.length + 1}`;
    if (seenIds.has(id)) {
      res.status(400).json({ message: `服务商配置 ID 重复：${id}` });
      return;
    }
    seenIds.add(id);

    const prev = existingById.get(id);
    const hasNewKey = Boolean(typeof p.apiKey === 'string' && p.apiKey.trim());
    if (!hasNewKey && p.clearApiKey !== true && prev?.api_key_encrypted && !isSameOrigin(normalizedUrl, prev.api_url)) {
      res.status(400).json({ message: '接口地址已变更，请重新输入或清除 API Key 后再保存' });
      return;
    }
    const apiKeyEncrypted = hasNewKey
      ? encrypt(String(p.apiKey).trim())
      : p.clearApiKey === true
      ? ''
      : prev?.api_key_encrypted || '';

    const models = Array.isArray(p.models)
      ? [...new Set(p.models.map((m) => String(m ?? '').trim()).filter(Boolean))]
      : [];
    const enabledModels = Array.isArray(p.enabledModels)
      ? p.enabledModels.map((m) => String(m ?? '').trim()).filter((m) => models.includes(m))
      : [];
    const model =
      (typeof p.model === 'string' && p.model.trim()) ||
      enabledModels[0] ||
      models[0] ||
      '';

    prepared.push({
      id,
      name: String(p.name || 'Custom').trim(),
      provider: isServerProviderType(p.provider) ? p.provider : 'custom',
      apiUrl: normalizedUrl,
      apiKeyEncrypted,
      models,
      enabledModels,
      model,
      compat: normalizeCompat(p.compat),
      isActive: false,
    });
  }

  const targetActiveId = typeof activeProfileId === 'string' ? activeProfileId : '';
  const active =
    prepared.find((p) => p.id === targetActiveId && (p.enabledModels.length || p.model)) ||
    prepared.find((p) => p.id === targetActiveId) ||
    prepared.find((p) => p.enabledModels.length || p.model) ||
    prepared[0] ||
    null;

  if (active) active.isActive = true;

  replaceLlmProfiles(req.session.userId!, prepared);
  res.json({ ok: true, activeProfileId: active?.id || '' });
});

const fetchUpstreamModels = async (
  apiUrl: string,
  apiKey: string,
  res: Response,
  provider = '',
  compat: CompatConfig = {}
): Promise<void> => {
  const isAnthropic = isAnthropicUpstream(apiUrl, provider);
  const url = isAnthropic
    ? normalizeAnthropicUrls(apiUrl).modelsUrl
    : normalizeOpenAiUrls(apiUrl.replace(/\/messages$/i, '')).modelsUrl;
  const headers = buildProviderHeaders({
    protocol: isAnthropic ? 'anthropic' : 'openai',
    apiKey,
    includeJson: false,
    compat,
  });
  try {
    const upstream = await safeFetch(url, {
      headers,
      signal: AbortSignal.timeout(10000),
    });
    if (!upstream.ok) {
      const detail = await readUpstreamError(upstream, apiKey);
      sendUpstreamError(res, upstream.status, detail);
      return;
    }
    const data: unknown = await upstream.json();
    const rawList = isRecord(data) && Array.isArray(data.data) ? data.data : [];
    const ids = rawList
      .map((m) => (isRecord(m) && typeof m.id === 'string' ? m.id : ''))
      .filter(Boolean);
    res.json({ data: ids.map((id) => ({ id })) });
  } catch (error) {
    if (error instanceof UpstreamUrlError) {
      res.status(400).json({ message: error.message });
      return;
    }
    const msg = redactSecrets(getErrorName(error) === 'TimeoutError' ? '连接超时' : getErrorMessage(error), apiKey);
    res.status(502).json({ message: `无法获取模型列表：${msg}` });
  }
};

router.get('/models', async (req: Request, res: Response) => {
  const profileId = typeof req.query.profileId === 'string' ? req.query.profileId.trim() : '';
  const saved = profileId
    ? getLlmProfileById(req.session.userId!, profileId)
    : getActiveLlmProfile(req.session.userId!);
  if (profileId && !saved) {
    res.status(404).json({ message: '所选模型服务商不存在或已删除' });
    return;
  }
  const apiUrl = (saved?.api_url || '').trim();
  if (!apiUrl) {
    res.status(400).json({ message: '尚未配置 API 接口地址' });
    return;
  }
  await fetchUpstreamModels(
    apiUrl,
    decrypt(saved?.api_key_encrypted || ''),
    res,
    saved?.provider || '',
    normalizeCompat(saved?.compat)
  );
});

const probeUpstreamModel = async (
  {
    apiUrl,
    apiKey,
    model,
    provider,
    compat = {},
  }: { apiUrl: string; apiKey: string; model: string; provider: string; compat?: CompatConfig },
  res: Response
): Promise<void> => {
  const isAnthropic = isAnthropicUpstream(apiUrl, provider);
  const isOllamaNativeApi = isOllamaNativeUpstream(apiUrl, provider);
  const protocol: ProviderProtocol = isAnthropic ? 'anthropic' : isOllamaNativeApi ? 'ollama' : 'openai';
  const url = isAnthropic
    ? normalizeAnthropicUrls(apiUrl).messagesUrl
    : isOllamaNativeApi
    ? normalizeOllamaChatUrl(apiUrl)
    : normalizeOpenAiUrls(apiUrl).chatUrl;
  const body = buildProtocolProbeBody({ protocol, apiUrl, provider, model, compat });
  const headers = buildProviderHeaders({ protocol, apiKey, compat });

  const startedAt = Date.now();
  try {
    const { response: upstream, errorDetail } = await fetchJsonWithAdaptiveRetry({
      fetchImpl: safeFetch,
      url,
      headers,
      body,
      signal: AbortSignal.timeout(30000),
      protocol,
      readError: (r) => readUpstreamError(r, apiKey),
      maxRetries: isOllamaNativeApi ? 0 : 3,
    });
    if (!upstream || !upstream.ok) {
      const status = upstream?.status ?? 502;
      const errDetail = redactSecrets(
        errorDetail || (upstream ? await readUpstreamError(upstream, apiKey) : 'Upstream request failed'),
        apiKey
      );
      sendUpstreamError(res, status, errDetail, '模型调用失败');
      return;
    }
    await upstream.json();
    res.json({ modelOk: true, elapsedMs: Date.now() - startedAt });
  } catch (error) {
    if (error instanceof UpstreamUrlError) {
      res.status(400).json({ message: error.message });
      return;
    }
    const msg = redactSecrets(getErrorName(error) === 'TimeoutError' ? '连接超时' : getErrorMessage(error), apiKey);
    res.status(502).json({ message: `模型调用失败：${msg}` });
  }
};

router.post('/models/test', async (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const { apiUrl = '', apiKey = '', model = '', provider = '', profileId = '', compat } = body;
  const url = typeof apiUrl === 'string' ? apiUrl.trim() : '';
  if (!url) {
    res.status(400).json({ message: '请填写 API 接口地址' });
    return;
  }

  const trimmedKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  const safeProfileId = typeof profileId === 'string' ? profileId.trim() : '';
  const saved = safeProfileId ? getLlmProfileById(req.session.userId!, safeProfileId) : null;
  let key = trimmedKey;
  if (!key && body.clearApiKey !== true && saved?.api_key_encrypted) {
    if (!isSameOrigin(url, saved.api_url)) {
      res.status(400).json({ message: '接口地址已变更，请重新输入 API Key 后再测试' });
      return;
    }
    key = decrypt(saved.api_key_encrypted);
  }
  const resolvedCompat = normalizeCompat(compat ?? saved?.compat);
  const safeModel = typeof model === 'string' ? model.trim() : '';
  const safeProvider = typeof provider === 'string' ? provider : '';
  if (safeModel) {
    await probeUpstreamModel(
      { apiUrl: url, apiKey: key, model: safeModel, provider: safeProvider, compat: resolvedCompat },
      res
    );
    return;
  }
  await fetchUpstreamModels(url, key, res, safeProvider, resolvedCompat);
});

const createStreamWriter = (res: Response, apiKey: string) => {
  const secret = apiKey?.trim() || '';
  const pending = new Map<string, { index: number | string; field: string; text: string }>();
  const write = (data: unknown): void => {
    const json = JSON.stringify(data, (_key, value: unknown) =>
      typeof value === 'string' && secret.length >= 6 ? value.replaceAll(secret, '[REDACTED]') : value
    );
    res.write(`data: ${json}\n\n`);
  };
  const flush = (): void => {
    for (const { index, field, text } of pending.values()) {
      write({ choices: [{ index, delta: { [field]: text } }] });
    }
    pending.clear();
  };
  const send = (frame: Record<string, unknown>): void => {
    if (secret.length >= 6 && Array.isArray(frame.choices)) {
      for (const [pos, choice] of frame.choices.entries()) {
        if (!isRecord(choice)) continue;
        const index =
          typeof choice.index === 'number' || typeof choice.index === 'string' ? choice.index : pos;
        const delta = choice.delta;
        if (!isRecord(delta)) continue;
        for (const field of ['content', 'reasoning', 'reasoning_content'] as const) {
          const val = delta[field];
          if (typeof val !== 'string' || !val) continue;
          const key = `${index}:${field}`;
          const text = (pending.get(key)?.text || '') + val;
          pending.delete(key);
          const last = text.lastIndexOf(secret);
          const start = Math.max(last < 0 ? 0 : last + secret.length, text.length - secret.length + 1);
          let tail = text.indexOf(secret[0], start);
          while (tail !== -1 && !secret.startsWith(text.slice(tail))) {
            tail = text.indexOf(secret[0], tail + 1);
          }
          if (tail !== -1) pending.set(key, { index, field, text: text.slice(tail) });
          delta[field] = tail === -1 ? text : text.slice(0, tail);
        }
      }
    }
    write(frame);
  };
  return { send, flush };
};

async function forwardStream(
  upstream: globalThis.Response,
  res: Response,
  apiKey: string,
  protocol: ProviderProtocol
): Promise<void> {
  if (!upstream.body) {
    throw new Error('上游未返回流式响应体');
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  const { send, flush } = createStreamWriter(res, apiKey);
  const delta = (fields: Record<string, unknown>) => send({ choices: [{ delta: fields }] });
  const usage = (prompt: number, completion: number) =>
    send({
      choices: [],
      usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion },
    });
  let inputTokens = 0;
  let errorEvent = false;
  let buffer = '';
  let finished = false;
  let hasFinishReason = false;

  const fail = (detail?: string) => {
    flush();
    send({ error: { message: redactSecrets(detail || '上游流式响应错误', apiKey) } });
    finished = true;
  };

  const handleLine = (line: string) => {
    let data = line.trim();
    if (!data) {
      if (errorEvent) fail();
      return;
    }
    if (protocol !== 'ollama') {
      if (/^event\s*:\s*error$/i.test(data)) {
        errorEvent = true;
        return;
      }
      if (data.startsWith(':')) {
        res.write(': keep-alive\n\n');
        return;
      }
      if (data.startsWith('data:')) data = data.slice(5).trim();
      else if (!data.startsWith('{')) return;
      if (data === '[DONE]') {
        if (errorEvent) fail();
        finished = true;
        return;
      }
      if (!data) return;
    }
    let chunk: unknown;
    try {
      chunk = JSON.parse(data);
    } catch {
      fail(errorEvent ? data : '上游流式响应格式错误');
      return;
    }
    if (!isRecord(chunk)) {
      if (errorEvent) fail('上游流式响应错误');
      return;
    }
    if (errorEvent || chunk.error || chunk.type === 'error') {
      const error = chunk.error || chunk;
      fail(
        typeof error === 'string'
          ? error
          : isRecord(error) && typeof error.message === 'string'
          ? error.message
          : JSON.stringify(error)
      );
      return;
    }

    if (protocol === 'openai') {
      if (
        Array.isArray(chunk.choices) &&
        chunk.choices.some((choice) => isRecord(choice) && Boolean(choice.finish_reason))
      ) {
        hasFinishReason = true;
      }
      send(chunk);
    } else if (protocol === 'anthropic') {
      if (chunk.type === 'message_start') {
        const msg = isRecord(chunk.message) ? chunk.message : null;
        const msgUsage = msg && isRecord(msg.usage) ? msg.usage : null;
        inputTokens = typeof msgUsage?.input_tokens === 'number' ? msgUsage.input_tokens : 0;
      } else if (chunk.type === 'content_block_delta') {
        const d = isRecord(chunk.delta) ? chunk.delta : null;
        if (d?.type === 'thinking_delta') delta({ reasoning: d.thinking });
        if (d?.type === 'text_delta') delta({ content: d.text });
      } else if (
        chunk.type === 'message_delta' &&
        isRecord(chunk.usage) &&
        typeof chunk.usage.output_tokens === 'number'
      ) {
        usage(inputTokens, chunk.usage.output_tokens);
      } else if (chunk.type === 'message_stop') {
        finished = true;
      }
    } else {
      const msg = isRecord(chunk.message) ? chunk.message : null;
      if (msg?.thinking) delta({ reasoning: msg.thinking });
      if (msg?.content) delta({ content: msg.content });
      if (chunk.done) {
        if (typeof chunk.prompt_eval_count === 'number' || typeof chunk.eval_count === 'number') {
          usage(
            typeof chunk.prompt_eval_count === 'number' ? chunk.prompt_eval_count : 0,
            typeof chunk.eval_count === 'number' ? chunk.eval_count : 0
          );
        }
        finished = true;
      }
    }
  };

  try {
    while (!finished) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      buffer = done ? '' : (lines.pop() ?? '');
      for (const line of lines) {
        handleLine(line);
        if (finished) break;
      }
      if (done) break;
    }
    if (finished) await reader.cancel().catch(() => {});
    if (!finished && (errorEvent || !hasFinishReason)) fail('上游连接中断，回复不完整');
    flush();
    res.end('data: [DONE]\n\n');
  } finally {
    reader.releaseLock();
  }
}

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

async function proxyOpenAiCompat({
  config,
  apiKey,
  messages,
  model,
  think,
  options,
  signal,
  res,
}: ProxyContext): Promise<void> {
  const { chatUrl: url } = normalizeOpenAiUrls(config.api_url);
  const targetModel = model || config.model;
  const compat = normalizeCompat(config.compat);
  const body = buildOpenAiChatBody({
    apiUrl: config.api_url,
    provider: config.provider || '',
    model: targetModel,
    messages,
    stream: true,
    think: Boolean(think),
    options,
    compat,
  });
  const headers = buildProviderHeaders({ protocol: 'openai', apiKey, compat });

  const { response: upstream, errorDetail } = await fetchJsonWithAdaptiveRetry({
    fetchImpl: safeFetch,
    url,
    headers,
    body,
    signal,
    protocol: 'openai',
    readError: (r) => readUpstreamError(r, apiKey),
  });

  if (!upstream || !upstream.ok || !upstream.body) {
    const status = upstream?.status ?? 502;
    const detail = redactSecrets(
      errorDetail || (upstream ? await readUpstreamError(upstream, apiKey) : 'Upstream request failed'),
      apiKey
    );
    sendUpstreamError(res, status, detail);
    return;
  }

  await forwardStream(upstream, res, apiKey, 'openai');
}

async function proxyAnthropicNative({
  config,
  apiKey,
  messages,
  model,
  think,
  options,
  signal,
  res,
}: ProxyContext): Promise<void> {
  const { messagesUrl: url } = normalizeAnthropicUrls(config.api_url);
  const targetModel = model || config.model;
  const compat = normalizeCompat(config.compat);
  const body = buildAnthropicMessagesBody({
    apiUrl: config.api_url,
    model: targetModel,
    messages,
    stream: true,
    think: Boolean(think),
    options,
    compat,
  });
  const headers = buildProviderHeaders({ protocol: 'anthropic', apiKey, compat });

  const { response: upstream, errorDetail } = await fetchJsonWithAdaptiveRetry({
    fetchImpl: safeFetch,
    url,
    headers,
    body,
    signal,
    protocol: 'anthropic',
    readError: (r) => readUpstreamError(r, apiKey),
  });

  if (!upstream || !upstream.ok || !upstream.body) {
    const status = upstream?.status ?? 502;
    const detail = redactSecrets(
      errorDetail || (upstream ? await readUpstreamError(upstream, apiKey) : 'Upstream request failed'),
      apiKey
    );
    sendUpstreamError(res, status, detail);
    return;
  }

  await forwardStream(upstream, res, apiKey, 'anthropic');
}

async function proxyOllamaNative({
  config,
  apiKey,
  messages,
  model,
  think,
  options,
  signal,
  res,
}: ProxyContext): Promise<void> {
  const url = normalizeOllamaChatUrl(config.api_url);
  const compat = normalizeCompat(config.compat);
  const headers = buildProviderHeaders({ protocol: 'openai', apiKey, compat });
  const ollamaOptions: Record<string, number> = {};
  if (typeof options.temperature === 'number' && Number.isFinite(options.temperature)) {
    ollamaOptions.temperature = options.temperature;
  }
  if (typeof options.topP === 'number' && Number.isFinite(options.topP)) {
    ollamaOptions.top_p = options.topP;
  }
  if (typeof options.maxTokens === 'number' && Number.isFinite(options.maxTokens) && options.maxTokens > 0) {
    ollamaOptions.num_predict = Math.round(options.maxTokens);
  }

  const upstream = await safeFetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: model || config.model,
      messages: messages.map(toOllamaMessage),
      stream: true,
      think: Boolean(think),
      ...(Object.keys(ollamaOptions).length ? { options: ollamaOptions } : {}),
    }),
    signal,
  });

  if (!upstream.ok || !upstream.body) {
    const detail = await readUpstreamError(upstream, apiKey);
    sendUpstreamError(res, upstream.status, detail);
    return;
  }

  await forwardStream(upstream, res, apiKey, 'ollama');
}

router.post('/chat/completions', chatRateLimiter, async (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const { messages, model = '', think = false, options = {}, profileId = '' } = body;
  const safeProfileId = typeof profileId === 'string' ? profileId.trim() : '';
  const config = safeProfileId
    ? getLlmProfileById(req.session.userId!, safeProfileId)
    : getActiveLlmProfile(req.session.userId!);
  if (safeProfileId && !config) {
    res.status(404).json({ message: '所选模型服务商不存在或已删除' });
    return;
  }
  if (!config?.api_url) {
    res.status(400).json({ message: '尚未配置模型服务，请先在设置里保存 API 地址' });
    return;
  }

  const apiKey = decrypt(config.api_key_encrypted);
  if (!Array.isArray(messages) || messages.length === 0 || !messages.every(isProtocolMessage)) {
    res.status(400).json({ message: 'messages 不能为空' });
    return;
  }

  const upstreamController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) upstreamController.abort();
  });

  const proxy = isAnthropicUpstream(config.api_url, config.provider)
    ? proxyAnthropicNative
    : isOllamaNativeUpstream(config.api_url, config.provider)
    ? proxyOllamaNative
    : proxyOpenAiCompat;

  try {
    await proxy({
      config,
      apiKey,
      messages,
      model: typeof model === 'string' ? model : '',
      think: Boolean(think),
      options: toSamplingOptions(options),
      signal: upstreamController.signal,
      res,
    });
  } catch (error) {
    if (getErrorName(error) === 'AbortError') return;
    if (!res.headersSent) {
      if (error instanceof UpstreamUrlError) {
        res.status(400).json({ message: `模型服务地址不被允许：${error.message}` });
        return;
      }
      res.status(502).json({ message: `无法连接模型服务：${redactSecrets(getErrorMessage(error), apiKey)}` });
    } else {
      console.error('上游流转发出错:', redactSecrets(getErrorMessage(error), apiKey));
      if (!res.writableEnded) {
        try {
          res.write(
            `data: ${JSON.stringify({
              error: { message: `上游连接中断，回复不完整（${redactSecrets(getErrorMessage(error), apiKey)}）` },
            })}\n\n`
          );
          res.write('data: [DONE]\n\n');
        } catch {
          // Connection already closed.
        }
        res.end();
      }
    }
  }
});

export default router;
