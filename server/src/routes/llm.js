// LLM 配置管理 + 请求代理。
//
// 设计目的：
// 1. 真实的 API Key 只存在服务端（加密落库），前端和浏览器网络面板都看不到明文；
// 2. 代理转发天然绕开浏览器 CORS 限制——服务端对服务端请求不受同源策略约束；
// 3. 响应体形状与前端 apis/providers/openai.js 已经在解析的 OpenAI SSE 格式一致，
//    前端只需要新增一个 BackendProvider 做转发，不需要改消息解析逻辑。

import { Router } from 'express';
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
} from '../../../shared/llmProtocol.js';

const router = Router();
router.use(requireAuth);

// 已登录用户共用同一份上游 API Key，转发即产生真金白银的调用成本，
// 因此按用户 id 限流（每分钟 30 次）。可用环境变量覆盖。
const chatRateLimiter = createRateLimiter({
  windowMs: Number(process.env.LLM_RATE_WINDOW_MS) || 60 * 1000,
  max: Number(process.env.LLM_RATE_MAX) || 30,
  keyFn: (req) => req.session.userId,
  message: '模型请求过于频繁',
});

// 上游错误响应优先按 JSON 解析出可读 message，并脱敏潜在回显的密钥
const readUpstreamError = async (upstream, apiKey = '') => {
  const raw = await upstream.text().catch(() => '');
  let detail = raw;
  try {
    const json = JSON.parse(raw);
    detail = json?.error?.message || json?.message || raw;
  } catch {
    detail = raw;
  }
  return redactSecrets(detail, apiKey);
};

// 浏览器将站内 401 视为会话过期。上游拒绝密钥时保留原状态供 UI 定位，避免误退出登录。
const sendUpstreamError = (res, status, detail, label = '上游返回错误') => {
  if (status === 401) {
    return res.status(502).json({
      code: 'UPSTREAM_AUTH_FAILED',
      upstreamStatus: status,
      message: `模型服务鉴权失败，请检查 API Key（上游 HTTP 401）：${detail}`,
    });
  }
  return res.status(status >= 400 ? status : 502).json({ message: `${label} (${status}): ${detail}` });
};

const isSameOrigin = (urlA, urlB) => {
  try {
    return new URL(String(urlA || '')).origin === new URL(String(urlB || '')).origin;
  } catch {
    return false;
  }
};

// 读取当前用户的多服务商配置列表（仅返回 hasApiKey 与脱敏尾号，绝不回传明文 Key）。
router.get('/profiles', (req, res) => {
  const rows = getLlmProfiles(req.session.userId);
  if (rows.length === 0) {
    return res.json({ profiles: [], activeProfileId: '' });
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
  return res.json({ profiles, activeProfileId: active?.id || '' });
});

// 保存多服务商配置列表。
router.put('/profiles', (req, res) => {
  const { profiles = [], activeProfileId = '' } = req.body || {};
  if (!Array.isArray(profiles)) {
    return res.status(400).json({ message: 'profiles 必须是数组' });
  }

  const existingById = new Map(getLlmProfiles(req.session.userId).map((p) => [p.id, p]));

  const seenIds = new Set();
  const validInput = profiles.filter((p) => p && typeof p.apiUrl === 'string' && p.apiUrl.trim());
  const prepared = [];
  for (const p of validInput) {
    let normalizedUrl;
    try {
      normalizedUrl = parseUpstreamUrl(p.apiUrl).toString();
    } catch (error) {
      if (error instanceof UpstreamUrlError) return res.status(400).json({ message: error.message });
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
      return res.status(400).json({ message: `服务商配置 ID 重复：${id}` });
    }
    seenIds.add(id);

    const prev = existingById.get(id);
    const hasNewKey = Boolean(p.apiKey && String(p.apiKey).trim());
    // 防止在未重输或清空 API Key 的情况下更改域名，导致服务端将旧 Key 拷贝并外发到新域名
    if (!hasNewKey && p.clearApiKey !== true && prev?.api_key_encrypted && !isSameOrigin(normalizedUrl, prev.api_url)) {
      return res.status(400).json({ message: '接口地址已变更，请重新输入或清除 API Key 后再保存' });
    }
    const apiKeyEncrypted = hasNewKey
      ? encrypt(String(p.apiKey).trim())
      : p.clearApiKey === true
      ? ''
      : prev?.api_key_encrypted || '';

    const models = Array.isArray(p.models)
      ? [...new Set(p.models.map((m) => String(m || '').trim()).filter(Boolean))]
      : [];
    const enabledModels = Array.isArray(p.enabledModels)
      ? p.enabledModels.map((m) => String(m || '').trim()).filter((m) => models.includes(m))
      : [];
    const model =
      (p.model && String(p.model).trim()) ||
      enabledModels[0] ||
      models[0] ||
      '';

    prepared.push({
      id,
      name: String(p.name || 'Custom').trim(),
      provider: ['custom', 'ollama', 'anthropic'].includes(p.provider) ? p.provider : 'custom',
      apiUrl: normalizedUrl,
      apiKeyEncrypted,
      models,
      enabledModels,
      model,
      compat: normalizeCompat(p.compat),
      isActive: false,
    });
  }

  let active =
    prepared.find((p) => p.id === activeProfileId && (p.enabledModels.length || p.model)) ||
    prepared.find((p) => p.id === activeProfileId) ||
    prepared.find((p) => p.enabledModels.length || p.model) ||
    prepared[0] ||
    null;

  if (active) active.isActive = true;

  replaceLlmProfiles(req.session.userId, prepared);
  res.json({ ok: true, activeProfileId: active?.id || '' });
});

// 向上游请求可用模型列表并统一响应格式。
// 由服务端发起请求：既能带上加密存储的 Key，又绕开浏览器直连各模型商 /models 的 CORS 限制。
const fetchUpstreamModels = async (apiUrl, apiKey, res, provider = '', compat = {}) => {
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
      return sendUpstreamError(res, upstream.status, detail);
    }
    const data = await upstream.json();
    // 兼容 OpenAI / Anthropic（{ data:[{id}] }）与 Ollama（/v1/models 同样是该形状）
    const ids = Array.isArray(data?.data) ? data.data.map((m) => m.id).filter(Boolean) : [];
    res.json({ data: ids.map((id) => ({ id })) });
  } catch (error) {
    // 地址被安全策略拒绝属于「用户填错了」，是 400 不是 502——502 会让人以为是上游挂了
    if (error instanceof UpstreamUrlError) {
      return res.status(400).json({ message: error.message });
    }
    const msg = redactSecrets(error.name === 'TimeoutError' ? '连接超时' : error.message, apiKey);
    res.status(502).json({ message: `无法获取模型列表：${msg}` });
  }
};

// 拉取当前账号已保存配置对应的模型列表（模型选择器用），密钥从加密存储解出，不经浏览器。
router.get('/models', async (req, res) => {
  const profileId = typeof req.query.profileId === 'string' ? req.query.profileId.trim() : '';
  const saved = profileId
    ? getLlmProfileById(req.session.userId, profileId)
    : getActiveLlmProfile(req.session.userId);
  if (profileId && !saved) {
    return res.status(404).json({ message: '所选模型服务商不存在或已删除' });
  }
  const apiUrl = (saved?.api_url || '').trim();
  if (!apiUrl) return res.status(400).json({ message: '尚未配置 API 接口地址' });
  await fetchUpstreamModels(
    apiUrl,
    decrypt(saved?.api_key_encrypted || ''),
    res,
    saved?.provider || '',
    normalizeCompat(saved?.compat)
  );
});

// 模型可用性探测：向上游发一条最小对话请求（非流式、几个 token 就停），
// 验证"这个模型真的能对话"，而不只是接口能连通——网关通了但模型名错误/无权限/欠费
// 的情况只有真正调用一次才能暴露。
const probeUpstreamModel = async ({ apiUrl, apiKey, model, provider, compat = {} }, res) => {
  const isAnthropic = isAnthropicUpstream(apiUrl, provider);
  const isOllamaNativeApi = isOllamaNativeUpstream(apiUrl, provider);
  const protocol = isAnthropic ? 'anthropic' : isOllamaNativeApi ? 'ollama' : 'openai';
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
    if (!upstream.ok) {
      const errDetail = redactSecrets(
        errorDetail || (await readUpstreamError(upstream, apiKey)),
        apiKey
      );
      return sendUpstreamError(res, upstream.status, errDetail, '模型调用失败');
    }
    await upstream.json();
    res.json({ modelOk: true, elapsedMs: Date.now() - startedAt });
  } catch (error) {
    if (error instanceof UpstreamUrlError) {
      return res.status(400).json({ message: error.message });
    }
    const msg = redactSecrets(error.name === 'TimeoutError' ? '连接超时' : error.message, apiKey);
    res.status(502).json({ message: `模型调用失败：${msg}` });
  }
};

// 设置页"测试连接"：用表单里的临时地址/密钥验证可用性（保存前即可校验）。
// 密钥必须走 POST body——绝不能放 URL 查询串，否则会明文出现在反向代理访问日志、
// 浏览器网络面板的 URL 一栏等处。apiKey 为空则回退到已保存的 Key（改地址不重输密钥的场景）。
// 不带 model：拉模型列表验证接口连通；带 model：做一次最小对话探测验证模型可用。
router.post('/models/test', async (req, res) => {
  const { apiUrl = '', apiKey = '', model = '', provider = '', profileId = '', compat } = req.body || {};
  const url = typeof apiUrl === 'string' ? apiUrl.trim() : '';
  if (!url) return res.status(400).json({ message: '请填写 API 接口地址' });

  const trimmedKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  const safeProfileId = typeof profileId === 'string' ? profileId.trim() : '';
  const saved = safeProfileId ? getLlmProfileById(req.session.userId, safeProfileId) : null;
  let key = trimmedKey;
  // 防止更换接口域名时把服务端加密保存的旧 Key 外发到第三方域名
  if (!key && req.body?.clearApiKey !== true && saved?.api_key_encrypted) {
    if (!isSameOrigin(url, saved.api_url)) {
      return res.status(400).json({ message: '接口地址已变更，请重新输入 API Key 后再测试' });
    }
    key = decrypt(saved.api_key_encrypted);
  }
  const resolvedCompat = normalizeCompat(compat ?? saved?.compat);
  const safeModel = typeof model === 'string' ? model.trim() : '';
  const safeProvider = typeof provider === 'string' ? provider : '';
  if (safeModel) {
    return probeUpstreamModel(
      { apiUrl: url, apiKey: key, model: safeModel, provider: safeProvider, compat: resolvedCompat },
      res
    );
  }
  await fetchUpstreamModels(url, key, res, safeProvider, resolvedCompat);
});

// 逐个 choice 和字段只暂存可能是密钥开头的后缀，正常文字仍即时发送。
// 按解析后的字符串处理，避免误改 JSON 的字段名或拆开转义序列。
const createStreamWriter = (res, apiKey) => {
  const secret = apiKey?.trim() || '';
  const pending = new Map();
  const write = (data) => {
    const json = JSON.stringify(data, (_key, value) =>
      typeof value === 'string' && secret.length >= 6 ? value.replaceAll(secret, '[REDACTED]') : value
    );
    res.write(`data: ${json}\n\n`);
  };
  const flush = () => {
    for (const { index, field, text } of pending.values()) {
      write({ choices: [{ index, delta: { [field]: text } }] });
    }
    pending.clear();
  };
  const send = (frame) => {
    if (secret.length >= 6 && Array.isArray(frame.choices)) {
      for (const [pos, choice] of frame.choices.entries()) {
        const index = choice?.index ?? pos;
        const delta = choice?.delta;
        for (const field of ['content', 'reasoning', 'reasoning_content']) {
          if (typeof delta?.[field] !== 'string' || !delta[field]) continue;
          const key = `${index}:${field}`;
          const text = (pending.get(key)?.text || '') + delta[field];
          pending.delete(key);
          // 完整匹配交给 write 脱敏，仅在最后一次完整匹配之后寻找未完成的前缀。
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

// 三种流共用解码、脱敏和终止逻辑。只发一次 [DONE]，遇到流内错误立即取消上游。
async function forwardStream(upstream, res, apiKey, protocol) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  const { send, flush } = createStreamWriter(res, apiKey);
  const delta = (fields) => send({ choices: [{ delta: fields }] });
  const usage = (prompt, completion) => send({
    choices: [],
    usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion },
  });
  let inputTokens = 0;
  let errorEvent = false;
  let buffer = '';
  let finished = false;
  let hasFinishReason = false;

  const fail = (detail) => {
    flush();
    send({ error: { message: redactSecrets(detail || '上游流式响应错误', apiKey) } });
    finished = true;
  };

  const handleLine = (line) => {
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
    let chunk;
    try {
      chunk = JSON.parse(data);
    } catch {
      fail(errorEvent ? data : '上游流式响应格式错误');
      return;
    }
    if (errorEvent || chunk?.error || chunk?.type === 'error') {
      const error = chunk?.error || chunk;
      fail(typeof error === 'string' ? error : error?.message || JSON.stringify(error));
      return;
    }
    if (!chunk || typeof chunk !== 'object') return;

    if (protocol === 'openai') {
      if (chunk.choices?.some?.((choice) => choice?.finish_reason)) hasFinishReason = true;
      send(chunk);
    } else if (protocol === 'anthropic') {
      if (chunk.type === 'message_start') {
        inputTokens = chunk.message?.usage?.input_tokens || 0;
      } else if (chunk.type === 'content_block_delta') {
        if (chunk.delta?.type === 'thinking_delta') delta({ reasoning: chunk.delta.thinking });
        if (chunk.delta?.type === 'text_delta') delta({ content: chunk.delta.text });
      } else if (chunk.type === 'message_delta' && typeof chunk.usage?.output_tokens === 'number') {
        usage(inputTokens, chunk.usage.output_tokens);
      } else if (chunk.type === 'message_stop') {
        finished = true;
      }
    } else {
      if (chunk.message?.thinking) delta({ reasoning: chunk.message.thinking });
      if (chunk.message?.content) delta({ content: chunk.message.content });
      if (chunk.done) {
        if (typeof chunk.prompt_eval_count === 'number' || typeof chunk.eval_count === 'number') {
          usage(chunk.prompt_eval_count || 0, chunk.eval_count || 0);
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
      buffer = done ? '' : lines.pop();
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

async function proxyOpenAiCompat({ config, apiKey, messages, model, think, options = {}, signal, res }) {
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

  // 必须走 safeFetch：这里会把解密出的 Authorization 一并发往用户可控的地址，
  // 一旦地址指向内网，泄漏的不只是内网响应，还有上游 API Key。
  const { response: upstream, errorDetail } = await fetchJsonWithAdaptiveRetry({
    fetchImpl: safeFetch,
    url,
    headers,
    body,
    signal,
    protocol: 'openai',
    readError: (r) => readUpstreamError(r, apiKey),
  });

  if (!upstream.ok || !upstream.body) {
    const detail = redactSecrets(errorDetail || (await readUpstreamError(upstream, apiKey)), apiKey);
    return sendUpstreamError(res, upstream.status, detail);
  }

  return forwardStream(upstream, res, apiKey, 'openai');
}

async function proxyAnthropicNative({ config, apiKey, messages, model, think, options = {}, signal, res }) {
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

  if (!upstream.ok || !upstream.body) {
    const detail = redactSecrets(errorDetail || (await readUpstreamError(upstream, apiKey)), apiKey);
    return sendUpstreamError(res, upstream.status, detail);
  }

  return forwardStream(upstream, res, apiKey, 'anthropic');
}

async function proxyOllamaNative({ config, apiKey = '', messages, model, think, options = {}, signal, res }) {
  // apiUrl 通常配的是 OpenAI 兼容地址（.../v1），原生接口在同一 host 的 /api/chat 上
  const url = normalizeOllamaChatUrl(config.api_url);
  const compat = normalizeCompat(config.compat);
  const headers = buildProviderHeaders({ protocol: 'openai', apiKey, compat });
  const ollamaOptions = {};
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
    return sendUpstreamError(res, upstream.status, detail);
  }

  return forwardStream(upstream, res, apiKey, 'ollama');
}

// 转发聊天补全请求，流式把上游响应中转给前端（统一成 OpenAI SSE 格式）。
router.post('/chat/completions', chatRateLimiter, async (req, res) => {
  const { messages, model, think, options = {}, profileId = '' } = req.body || {};
  const safeProfileId = typeof profileId === 'string' ? profileId.trim() : '';
  const config = safeProfileId
    ? getLlmProfileById(req.session.userId, safeProfileId)
    : getActiveLlmProfile(req.session.userId);
  if (safeProfileId && !config) {
    return res.status(404).json({ message: '所选模型服务商不存在或已删除' });
  }
  if (!config?.api_url) {
    return res.status(400).json({ message: '尚未配置模型服务，请先在设置里保存 API 地址' });
  }

  const apiKey = decrypt(config.api_key_encrypted);
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ message: 'messages 不能为空' });
  }

  const upstreamController = new AbortController();
  // 客户端断开连接（用户点了停止 / 关闭页面）时，中止对上游的请求，
  // 避免后端继续为一个没人接收的响应付费/占用连接。
  // 注意：必须监听 res 的 'close' 而不是 req 的——现代 Node 里 req 流在
  // express.json() 读完请求体后会立即触发 'close'，若据此 abort 会把正常请求
  // 误杀成 AbortError，导致响应永不 end、客户端一直挂起。res 'close' 才是真正的
  // 连接关闭信号；且仅在响应尚未正常结束时才中止。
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
      model,
      think,
      options,
      signal: upstreamController.signal,
      res,
    });
  } catch (error) {
    if (error.name === 'AbortError') return; // 客户端已断开，无需再响应
    if (!res.headersSent) {
      // 地址被安全策略拒绝是配置问题（400），与「上游连不上」（502）要分开，
      // 否则用户看到 502 只会反复重试，不会想到去改设置里的地址。
      if (error instanceof UpstreamUrlError) {
        return res.status(400).json({ message: `模型服务地址不被允许：${error.message}` });
      }
      res.status(502).json({ message: `无法连接模型服务：${redactSecrets(error.message, apiKey)}` });
    } else {
      // 流已经开始，上游中途断了：不能再改状态码，也不能悄悄 end 让前端误以为
      // 回复正常结束。补发一个 OpenAI 流中错误的标准形态块（data: {"error":{...}}），
      // 前端识别后以错误气泡提示"回复不完整"，已收到的部分内容正常保留。
      console.error('上游流转发出错:', redactSecrets(error.message, apiKey));
      if (!res.writableEnded) {
        try {
          res.write(
            `data: ${JSON.stringify({
              error: { message: `上游连接中断，回复不完整（${redactSecrets(error.message, apiKey)}）` },
            })}\n\n`
          );
          res.write('data: [DONE]\n\n');
        } catch {
          // 写不进去说明连接也没了，无需处理
        }
        res.end();
      }
    }
  }
});

export default router;
