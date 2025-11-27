// LLM 配置管理 + 请求代理。
//
// 设计目的：
// 1. 真实的 API Key 只存在服务端（加密落库），前端和浏览器网络面板都看不到明文；
// 2. 代理转发天然绕开浏览器 CORS 限制——服务端对服务端请求不受同源策略约束；
// 3. 响应体形状与前端 apis/providers/openai.js 已经在解析的 OpenAI SSE 格式一致，
//    前端只需要新增一个 BackendProvider 做转发，不需要改消息解析逻辑。

import { Router } from 'express';
import {
  getLlmConfig,
  upsertLlmConfig,
  getLlmProfiles,
  getLlmProfileById,
  getActiveLlmProfile,
  replaceLlmProfiles,
} from '../db.js';
import { encrypt, decrypt } from '../crypto.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { safeFetch, parseUpstreamUrl, UpstreamUrlError } from '../upstreamUrl.js';

const ANTHROPIC_VERSION = '2023-06-01';
const THINK_BUDGET_BY_EFFORT = { low: 2048, medium: 4096, high: 8192 };

const maskApiKey = (key) => {
  const trimmed = String(key || '').trim();
  if (!trimmed) return '';
  if (trimmed.length < 8) return '••••';
  return `••••${trimmed.slice(-4)}`;
};

const isAnthropicUpstream = (apiUrl, provider = '') =>
  provider === 'anthropic' || /api\.anthropic\.com/i.test(String(apiUrl || ''));

const usesMaxCompletionTokens = (model) =>
  /(?:^|\/)(?:o[134](?:-|\b)|gpt-[5-9])/i.test(String(model || '').trim());

const supportsStreamUsage = (apiUrl) =>
  /api\.openai\.com|api\.deepseek\.com|dashscope\.aliyuncs\.com|openrouter\.ai|api\.moonshot\.cn|api\.siliconflow\.cn|api\.x\.ai|api\.groq\.com/i.test(
    apiUrl || ''
  );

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

// 上游错误响应优先按 JSON 解析出可读 message，拿不到再退回原始文本，
// 避免把一大坨 HTML/JSON 直接抛给前端。
const readUpstreamError = async (upstream) => {
  const raw = await upstream.text().catch(() => '');
  try {
    const json = JSON.parse(raw);
    return json?.error?.message || json?.message || raw;
  } catch {
    return raw;
  }
};

// 读取当前用户保存的配置。出于安全考虑不回传明文 Key，只回传是否已配置。
router.get('/config', (req, res) => {
  const config = getLlmConfig(req.session.userId);
  if (!config) {
    return res.json({ provider: 'custom', apiUrl: '', model: '', hasApiKey: false });
  }
  res.json({
    provider: config.provider,
    apiUrl: config.api_url,
    model: config.model,
    hasApiKey: Boolean(config.api_key_encrypted),
  });
});

// 保存/更新配置。apiKey 为空字符串时默认"保留原有 Key 不变"（避免每次保存都要求重新输入）；
// 显式传入 clearApiKey: true 时清空已保存密钥。
router.put('/config', (req, res) => {
  const { provider = 'custom', apiUrl = '', apiKey, model = '', clearApiKey = false } = req.body || {};
  if (!model.trim()) return res.status(400).json({ message: '请填写模型名称' });

  // 在落库这一步就把地址挡住：存进去的都是已校验的地址，后续每个转发点仍会再校验一次
  // （防止有人直接改数据库），但用户能在设置页立刻看到错误提示，而不是保存成功、发消息才报错。
  let normalized;
  try {
    normalized = parseUpstreamUrl(apiUrl).toString();
  } catch (error) {
    if (error instanceof UpstreamUrlError) return res.status(400).json({ message: error.message });
    throw error;
  }

  const existing = getLlmConfig(req.session.userId);
  const apiKeyEncrypted =
    apiKey && apiKey.trim()
      ? encrypt(apiKey.trim())
      : clearApiKey === true
      ? ''
      : existing?.api_key_encrypted || '';

  upsertLlmConfig(req.session.userId, { provider, apiUrl: normalized, apiKeyEncrypted, model: model.trim() });
  res.json({ ok: true });
});

// 读取当前用户的多服务商配置列表（仅返回 hasApiKey 与脱敏尾号，绝不回传明文 Key）。
// 若 llm_profiles 为空但旧单配置表有记录，则返回一条兼容映射条目。
router.get('/profiles', (req, res) => {
  const rows = getLlmProfiles(req.session.userId);
  if (rows.length > 0) {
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
        isActive: p.isActive,
      };
    });
    const active = profiles.find((p) => p.isActive) || profiles[0];
    return res.json({ profiles, activeProfileId: active?.id || '' });
  }

  const legacy = getLlmConfig(req.session.userId);
  if (!legacy || !legacy.api_url) {
    return res.json({ profiles: [], activeProfileId: '' });
  }
  const plain = decrypt(legacy.api_key_encrypted || '');
  const single = {
    id: 'default',
    name: legacy.provider === 'ollama' ? 'Ollama' : legacy.provider === 'anthropic' ? 'Anthropic' : 'Default',
    provider: legacy.provider || 'custom',
    apiUrl: legacy.api_url,
    hasApiKey: Boolean(legacy.api_key_encrypted),
    apiKeyMask: maskApiKey(plain),
    models: legacy.model ? [legacy.model] : [],
    enabledModels: legacy.model ? [legacy.model] : [],
    model: legacy.model || '',
    isActive: true,
  };
  res.json({ profiles: [single], activeProfileId: 'default' });
});

// 保存多服务商配置列表，同时把当前激活条目镜像回 llm_configs 以兼容旧调用方。
router.put('/profiles', (req, res) => {
  const { profiles = [], activeProfileId = '' } = req.body || {};
  if (!Array.isArray(profiles)) {
    return res.status(400).json({ message: 'profiles 必须是数组' });
  }

  const existingById = new Map(getLlmProfiles(req.session.userId).map((p) => [p.id, p]));
  const legacy = getLlmConfig(req.session.userId);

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

    const prev = existingById.get(p.id) || (p.id === 'default' ? legacy : null);
    const apiKeyEncrypted =
      p.apiKey && String(p.apiKey).trim()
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
      id: String(p.id || `profile-${prepared.length + 1}`),
      name: String(p.name || 'Custom').trim(),
      provider: ['custom', 'ollama', 'anthropic'].includes(p.provider) ? p.provider : 'custom',
      apiUrl: normalizedUrl,
      apiKeyEncrypted,
      models,
      enabledModels,
      model,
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
  if (active) {
    upsertLlmConfig(req.session.userId, {
      provider: active.provider,
      apiUrl: active.apiUrl,
      apiKeyEncrypted: active.apiKeyEncrypted,
      model: active.model,
    });
  }
  res.json({ ok: true, activeProfileId: active?.id || '' });
});

// 向上游请求可用模型列表并统一响应格式。
// 由服务端发起请求：既能带上加密存储的 Key，又绕开浏览器直连各模型商 /models 的 CORS 限制。
const fetchUpstreamModels = async (apiUrl, apiKey, res, provider = '') => {
  const base = apiUrl
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/messages$/i, '');
  const url = `${base}/models`;
  const isAnthropic = isAnthropicUpstream(apiUrl, provider);
  const headers = isAnthropic
    ? {
        'anthropic-version': ANTHROPIC_VERSION,
        ...(apiKey ? { 'x-api-key': apiKey } : {}),
      }
    : apiKey
    ? { Authorization: `Bearer ${apiKey}` }
    : {};
  try {
    const upstream = await safeFetch(url, {
      headers,
      signal: AbortSignal.timeout(10000),
    });
    if (!upstream.ok) {
      const detail = await readUpstreamError(upstream);
      return res.status(upstream.status).json({ message: `上游返回错误 (${upstream.status}): ${detail}` });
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
    const msg = error.name === 'TimeoutError' ? '连接超时' : error.message;
    res.status(502).json({ message: `无法获取模型列表：${msg}` });
  }
};

// 拉取当前账号已保存配置对应的模型列表（模型选择器用），密钥从加密存储解出，不经浏览器。
router.get('/models', async (req, res) => {
  const profileId = typeof req.query.profileId === 'string' ? req.query.profileId : '';
  const saved =
    (profileId && getLlmProfileById(req.session.userId, profileId)) ||
    getActiveLlmProfile(req.session.userId) ||
    getLlmConfig(req.session.userId);
  const apiUrl = (saved?.api_url || '').trim();
  if (!apiUrl) return res.status(400).json({ message: '尚未配置 API 接口地址' });
  await fetchUpstreamModels(apiUrl, decrypt(saved?.api_key_encrypted || ''), res, saved?.provider || '');
});

// 模型可用性探测：向上游发一条最小对话请求（非流式、几个 token 就停），
// 验证"这个模型真的能对话"，而不只是接口能连通——网关通了但模型名错误/无权限/欠费
// 的情况只有真正调用一次才能暴露。
const probeUpstreamModel = async ({ apiUrl, apiKey, model, provider }, res) => {
  const base = apiUrl.replace(/\/+$/, '');
  const isAnthropic = isAnthropicUpstream(apiUrl, provider);
  const isOllamaNativeApi = !isAnthropic && (provider === 'ollama' || /:11434\b/.test(base));
  const url = isAnthropic
    ? `${base.replace(/\/messages$/i, '')}/messages`
    : isOllamaNativeApi
    ? `${base.replace(/\/v1$/, '')}/api/chat`
    : /\/chat\/completions$/i.test(base)
    ? base
    : `${base}/chat/completions`;
  const buildBody = (useCompletionTokens) =>
    isAnthropic
      ? { model, max_tokens: 16, messages: [{ role: 'user', content: 'Hi' }] }
      : isOllamaNativeApi
      ? { model, messages: [{ role: 'user', content: 'Hi' }], stream: false, think: false, options: { num_predict: 8 } }
      : {
          model,
          messages: [{ role: 'user', content: 'Hi' }],
          stream: false,
          ...(useCompletionTokens ? { max_completion_tokens: 32 } : { max_tokens: 16 }),
        };
  const headers = isAnthropic
    ? {
        'Content-Type': 'application/json',
        'anthropic-version': ANTHROPIC_VERSION,
        ...(apiKey ? { 'x-api-key': apiKey } : {}),
      }
    : {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      };

  const startedAt = Date.now();
  try {
    const sendProbe = (useCompletionTokens) =>
      safeFetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(buildBody(useCompletionTokens)),
        // 对话探测比 /models 慢得多（要真跑一次推理），超时放宽
        signal: AbortSignal.timeout(30000),
      });

    const initialUseCompletion = !isAnthropic && usesMaxCompletionTokens(model);
    let upstream = await sendProbe(initialUseCompletion);
    let detail = '';
    if (!upstream.ok && !isOllamaNativeApi && !isAnthropic && upstream.status === 400) {
      detail = await readUpstreamError(upstream);
      if (/max_(?:completion_)?tokens/i.test(detail)) {
        upstream = await sendProbe(!initialUseCompletion);
        detail = '';
      }
    }
    if (!upstream.ok) {
      const errDetail = detail || (await readUpstreamError(upstream));
      return res.status(upstream.status).json({ message: `模型调用失败 (${upstream.status}): ${errDetail}` });
    }
    await upstream.json();
    res.json({ modelOk: true, elapsedMs: Date.now() - startedAt });
  } catch (error) {
    if (error instanceof UpstreamUrlError) {
      return res.status(400).json({ message: error.message });
    }
    const msg = error.name === 'TimeoutError' ? '连接超时' : error.message;
    res.status(502).json({ message: `模型调用失败：${msg}` });
  }
};

// 设置页"测试连接"：用表单里的临时地址/密钥验证可用性（保存前即可校验）。
// 密钥必须走 POST body——绝不能放 URL 查询串，否则会明文出现在反向代理访问日志、
// 浏览器网络面板的 URL 一栏等处。apiKey 为空则回退到已保存的 Key（改地址不重输密钥的场景）。
// 不带 model：拉模型列表验证接口连通；带 model：做一次最小对话探测验证模型可用。
router.post('/models/test', async (req, res) => {
  const { apiUrl = '', apiKey = '', model = '', provider = '', profileId = '' } = req.body || {};
  const url = apiUrl.trim();
  if (!url) return res.status(400).json({ message: '请填写 API 接口地址' });

  const saved =
    (profileId && getLlmProfileById(req.session.userId, profileId)) ||
    getLlmConfig(req.session.userId);
  const key = apiKey.trim() || decrypt(saved?.api_key_encrypted || '');
  if (model.trim()) {
    return probeUpstreamModel({ apiUrl: url, apiKey: key, model: model.trim(), provider }, res);
  }
  await fetchUpstreamModels(url, key, res, provider);
});

// 是否走 Ollama 原生 /api/chat 接口。Ollama 的 OpenAI 兼容层（/v1/chat/completions）
// 不支持 think 参数，思考型模型会把大段思维链堆在 reasoning 字段里拖慢首字节时间；
// 原生接口支持 think:false 直接跳过思考。
// 判定优先级：用户在设置里显式选择的 provided='ollama' > 端口号兜底猜测（:11434）。
const useOllamaNative = (config) =>
  config.provider === 'ollama' || /:11434\b/.test(config.api_url);

// 把 Ollama 原生 /api/chat 的 NDJSON chunk 转成前端已经在解析的 OpenAI SSE 格式，
// 这样协议差异完全在服务端吸收，前端 BaseProvider 不需要认识第二种格式。
const toSseChunk = (delta) =>
  `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;

// 与前端 src/apis/providers/thinkTags.js 的 buildProviderThinkParams 保持一致——
// 服务端转发（backend 模式）同样需要给这几家平台拼上各自的思考开关参数，
// 两端各自独立维护是因为前后端是两套构建产物，没有共用模块的路径。
const buildProviderThinkParams = (apiUrl, thinkEnabled, reasoningEffort = 'medium', model = '') => {
  const effort = ['low', 'medium', 'high'].includes(reasoningEffort) ? reasoningEffort : 'medium';
  if (/api\.anthropic\.com/.test(apiUrl)) {
    return thinkEnabled
      ? { thinking: { type: 'enabled', budget_tokens: THINK_BUDGET_BY_EFFORT[effort] } }
      : { thinking: { type: 'disabled' } };
  }
  if (/generativelanguage\.googleapis\.com/.test(apiUrl)) {
    return { reasoning_effort: thinkEnabled ? effort : 'none' };
  }
  if (/api\.openai\.com/.test(apiUrl) && usesMaxCompletionTokens(model) && thinkEnabled) {
    return { reasoning_effort: effort };
  }
  if (/dashscope\.aliyuncs\.com/.test(apiUrl)) {
    return { enable_thinking: thinkEnabled };
  }
  if (/open\.bigmodel\.cn/.test(apiUrl)) {
    return { thinking: { type: thinkEnabled ? 'enabled' : 'disabled' } };
  }
  return {};
};

const buildSamplingParams = ({ model = '', temperature, topP, maxTokens } = {}) => {
  const params = {};
  const isOpenAiReasoningOnly = /(?:^|\/)o[134](?:-|\b)/i.test(String(model || '').trim());
  if (typeof temperature === 'number' && Number.isFinite(temperature) && !isOpenAiReasoningOnly) {
    params.temperature = temperature;
  }
  if (typeof topP === 'number' && Number.isFinite(topP)) {
    params.top_p = topP;
  }
  if (typeof maxTokens === 'number' && Number.isFinite(maxTokens) && maxTokens > 0) {
    const rounded = Math.round(maxTokens);
    if (usesMaxCompletionTokens(model)) {
      params.max_completion_tokens = rounded;
    } else {
      params.max_tokens = rounded;
    }
  }
  return params;
};

const toAnthropicBlocks = (content) =>
  typeof content === 'string'
    ? content
      ? [{ type: 'text', text: content }]
      : []
    : Array.isArray(content)
    ? content
    : [];

const toAnthropicMessages = (messages = []) => {
  const systemParts = [];
  const converted = [];
  for (const msg of messages) {
    if (!msg) continue;
    if (msg.role === 'system') {
      const text = typeof msg.content === 'string' ? msg.content.trim() : '';
      if (text) systemParts.push(text);
      continue;
    }
    const role = msg.role === 'assistant' ? 'assistant' : 'user';
    let content = null;
    if (typeof msg.content === 'string') {
      if (!msg.content.trim()) continue;
      content = msg.content;
    } else if (Array.isArray(msg.content)) {
      const blocks = [];
      for (const part of msg.content) {
        if (!part) continue;
        if (part.type === 'text') {
          if (part.text) blocks.push({ type: 'text', text: part.text });
        } else if (part.type === 'image_url' && part.image_url?.url) {
          const url = String(part.image_url.url);
          const dataMatch = url.match(/^data:(image\/[^;]+);base64,(.+)$/i);
          if (dataMatch) {
            blocks.push({
              type: 'image',
              source: { type: 'base64', media_type: dataMatch[1], data: dataMatch[2] },
            });
          } else {
            blocks.push({ type: 'image', source: { type: 'url', url } });
          }
        }
      }
      if (!blocks.length) continue;
      content = blocks;
    } else {
      continue;
    }

    if (converted.length === 0 && role === 'assistant') continue;

    const prev = converted[converted.length - 1];
    if (prev && prev.role === role) {
      if (typeof prev.content === 'string' && typeof content === 'string') {
        prev.content = `${prev.content}\n\n${content}`;
      } else {
        prev.content = [...toAnthropicBlocks(prev.content), ...toAnthropicBlocks(content)];
      }
    } else {
      converted.push({ role, content });
    }
  }
  return { system: systemParts.join('\n\n'), messages: converted };
};

async function proxyOpenAiCompat({ config, apiKey, messages, model, think, options = {}, signal, res }) {
  let url = config.api_url.replace(/\/+$/, '');
  if (!url.endsWith('/chat/completions')) url = `${url}/chat/completions`;
  const targetModel = model || config.model;

  // 必须走 safeFetch：这里会把解密出的 Authorization 一并发往用户可控的地址，
  // 一旦地址指向内网，泄漏的不只是内网响应，还有上游 API Key。
  const upstream = await safeFetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: targetModel,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      stream: true,
      ...(supportsStreamUsage(config.api_url) ? { stream_options: { include_usage: true } } : {}),
      ...buildSamplingParams({ model: targetModel, ...options }),
      ...buildProviderThinkParams(config.api_url, Boolean(think), options.reasoningEffort, targetModel),
    }),
    signal,
  });

  if (!upstream.ok || !upstream.body) {
    const detail = await readUpstreamError(upstream);
    res.status(upstream.status).json({ message: `上游返回错误 (${upstream.status}): ${detail}` });
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    // 放在 nginx / 各类反代后面时，缺这个头会让整条 SSE 被缓冲成一次性返回，
    // 流式效果在生产环境静默失效（本地直连时看不出来）。
    'X-Accel-Buffering': 'no',
  });

  const reader = upstream.body.getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      res.write(value); // 已经是目标 SSE 格式，原样透传
    }
    // 只有正常走完才在这里收尾；上游中途断线时让异常带着未收尾的 res 冒泡，
    // 由路由层补发错误块告知前端"回复不完整"（若在这 end 了就没法再写了）
    res.end();
  } finally {
    reader.releaseLock();
  }
}

async function proxyAnthropicNative({ config, apiKey, messages, model, think, options = {}, signal, res }) {
  const base = config.api_url.replace(/\/+$/, '').replace(/\/messages$/i, '');
  const url = `${base}/messages`;
  const targetModel = model || config.model;
  const thinkEnabled = Boolean(think);
  const effort = ['low', 'medium', 'high'].includes(options.reasoningEffort)
    ? options.reasoningEffort
    : 'medium';
  const budgetTokens = THINK_BUDGET_BY_EFFORT[effort];
  const requestedMaxTokens =
    typeof options.maxTokens === 'number' && Number.isFinite(options.maxTokens) && options.maxTokens > 0
      ? Math.round(options.maxTokens)
      : 4096;
  const maxTokens = thinkEnabled ? Math.max(requestedMaxTokens, budgetTokens + 1024) : requestedMaxTokens;

  const { system, messages: anthropicMessages } = toAnthropicMessages(messages);
  const body = {
    model: targetModel,
    max_tokens: maxTokens,
    stream: true,
    messages: anthropicMessages,
    ...(system ? { system } : {}),
  };
  if (thinkEnabled) {
    body.thinking = { type: 'enabled', budget_tokens: budgetTokens };
  } else {
    if (typeof options.temperature === 'number' && Number.isFinite(options.temperature)) {
      body.temperature = options.temperature;
    }
    if (typeof options.topP === 'number' && Number.isFinite(options.topP)) {
      body.top_p = options.topP;
    }
  }

  const upstream = await safeFetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'anthropic-version': ANTHROPIC_VERSION,
      ...(apiKey ? { 'x-api-key': apiKey } : {}),
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!upstream.ok || !upstream.body) {
    const detail = await readUpstreamError(upstream);
    res.status(upstream.status).json({ message: `上游返回错误 (${upstream.status}): ${detail}` });
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let inputTokens = 0;
  let sentDone = false;
  const handleLine = (line) => {
    const cleaned = line.trim();
    if (!cleaned.startsWith('data:')) return;
    const dataStr = cleaned.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]') return;
    try {
      const parsed = JSON.parse(dataStr);
      if (parsed.type === 'message_start' && typeof parsed.message?.usage?.input_tokens === 'number') {
        inputTokens = parsed.message.usage.input_tokens;
      } else if (parsed.type === 'content_block_delta') {
        if (parsed.delta?.type === 'thinking_delta' && parsed.delta.thinking) {
          res.write(toSseChunk({ reasoning: parsed.delta.thinking }));
        } else if (parsed.delta?.type === 'text_delta' && parsed.delta.text) {
          res.write(toSseChunk({ content: parsed.delta.text }));
        }
      } else if (parsed.type === 'message_delta' && typeof parsed.usage?.output_tokens === 'number') {
        const outputTokens = parsed.usage.output_tokens;
        res.write(
          `data: ${JSON.stringify({
            choices: [],
            usage: {
              prompt_tokens: inputTokens,
              completion_tokens: outputTokens,
              total_tokens: inputTokens + outputTokens,
            },
          })}\n\n`
        );
      } else if (parsed.type === 'error') {
        res.write(
          `data: ${JSON.stringify({ error: { message: parsed.error?.message || 'Anthropic API error' } })}\n\n`
        );
      } else if (parsed.type === 'message_stop') {
        sentDone = true;
        res.write('data: [DONE]\n\n');
      }
    } catch {
      // 忽略无法解析的 SSE 行
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      lines.forEach(handleLine);
    }
    if (buffer.trim()) handleLine(buffer);
    if (!sentDone) res.write('data: [DONE]\n\n');
    res.end();
  } finally {
    reader.releaseLock();
  }
}

const toOllamaMessage = (msg) => {
  if (typeof msg.content === 'string') return { role: msg.role, content: msg.content };
  const parts = Array.isArray(msg.content) ? msg.content : [];
  const text = parts
    .filter((p) => p?.type === 'text' && p.text)
    .map((p) => p.text)
    .join('\n');
  const images = parts
    .filter((p) => p?.type === 'image_url')
    .map((p) => p.image_url?.url?.replace(/^data:[^,]+,/, ''))
    .filter(Boolean);
  return {
    role: msg.role,
    content: text,
    ...(images.length ? { images } : {}),
  };
};

async function proxyOllamaNative({ config, messages, model, think, options = {}, signal, res }) {
  // apiUrl 通常配的是 OpenAI 兼容地址（.../v1），原生接口在同一 host 的 /api/chat 上
  const url = `${config.api_url.replace(/\/+$/, '').replace(/\/v1$/, '')}/api/chat`;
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
    headers: { 'Content-Type': 'application/json' },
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
    const detail = await readUpstreamError(upstream);
    res.status(upstream.status).json({ message: `上游返回错误 (${upstream.status}): ${detail}` });
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    // 放在 nginx / 各类反代后面时，缺这个头会让整条 SSE 被缓冲成一次性返回，
    // 流式效果在生产环境静默失效（本地直连时看不出来）。
    'X-Accel-Buffering': 'no',
  });

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let sentDone = false;
  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const chunk = JSON.parse(trimmed);
      if (chunk.message?.thinking) res.write(toSseChunk({ reasoning: chunk.message.thinking }));
      if (chunk.message?.content) res.write(toSseChunk({ content: chunk.message.content }));
      if (chunk.done) {
        if (typeof chunk.prompt_eval_count === 'number' || typeof chunk.eval_count === 'number') {
          const promptTokens = chunk.prompt_eval_count || 0;
          const completionTokens = chunk.eval_count || 0;
          res.write(
            `data: ${JSON.stringify({
              choices: [],
              usage: {
                prompt_tokens: promptTokens,
                completion_tokens: completionTokens,
                total_tokens: promptTokens + completionTokens,
              },
            })}\n\n`
          );
        }
        if (!sentDone) {
          sentDone = true;
          res.write('data: [DONE]\n\n');
        }
      }
    } catch {
      // 忽略无法解析的行（理论上不会出现，防御性处理）
    }
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      lines.forEach(handleLine);
    }
    if (buffer.trim()) handleLine(buffer);
    if (!sentDone) res.write('data: [DONE]\n\n');
    // 同 proxyOpenAiCompat：正常走完才收尾，异常留给路由层补发错误块
    res.end();
  } finally {
    reader.releaseLock();
  }
}

// 转发聊天补全请求，流式把上游响应中转给前端（统一成 OpenAI SSE 格式）。
router.post('/chat/completions', chatRateLimiter, async (req, res) => {
  const { messages, model, think, options = {}, profileId = '' } = req.body || {};
  const config =
    (profileId && getLlmProfileById(req.session.userId, profileId)) ||
    getActiveLlmProfile(req.session.userId) ||
    getLlmConfig(req.session.userId);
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
    : useOllamaNative(config)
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
      res.status(502).json({ message: `无法连接模型服务：${error.message}` });
    } else {
      // 流已经开始，上游中途断了：不能再改状态码，也不能悄悄 end 让前端误以为
      // 回复正常结束。补发一个 OpenAI 流中错误的标准形态块（data: {"error":{...}}），
      // 前端识别后以错误气泡提示"回复不完整"，已收到的部分内容正常保留。
      console.error('上游流转发出错:', error);
      if (!res.writableEnded) {
        try {
          res.write(
            `data: ${JSON.stringify({ error: { message: `上游连接中断，回复不完整（${error.message}）` } })}\n\n`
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
