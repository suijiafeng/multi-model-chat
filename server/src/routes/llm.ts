import { Router, type Request, type Response } from 'express';
import {
  getLlmProfiles,
  getLlmProfileById,
  getActiveLlmProfile,
  replaceLlmProfiles,
} from '../db.js';
import { encrypt, decrypt } from '../crypto.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { createRateLimiter, envPositiveInt } from '../middleware/rateLimit.js';
import { parseUpstreamUrl, UpstreamUrlError } from '../upstreamUrl.js';
import {
  isAnthropicUpstream,
  isImageGenerationModel,
  isOllamaNativeUpstream,
  isSameOrigin,
  maskApiKey,
  normalizeCompat,
  redactSecrets,
  type ProtocolMessage,
  type SamplingOptions,
} from '../../../shared/llmProtocol.js';
import {
  isRecord,
  isServerProviderType,
  type LlmProfileRecord,
  type PreparedLlmProfile,
} from '../types.js';
import {
  INSTANCE_DEFAULT_PROFILE_ID,
  readInstanceDefaultLlm,
  toProxyConfigFromShared,
  toPublicInstanceDefaultProfile,
} from '../sharedLlm.js';
import {
  fetchUpstreamModels,
  getErrorMessage,
  getErrorName,
  probeUpstreamModel,
  proxyAnthropicNative,
  proxyImageGeneration,
  proxyOllamaNative,
  proxyOpenAiCompat,
} from './llmUpstream.js';

const router = Router();
router.use(requireAuth);

const chatRateLimiter = createRateLimiter({
  windowMs: envPositiveInt('LLM_RATE_WINDOW_MS', 60 * 1000),
  max: envPositiveInt('LLM_RATE_MAX', 30),
  keyFn: (req) => req.session.userId || 'unknown',
  message: '模型请求过于频繁',
});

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

const resolveProfileForRequest = (
  userId: string,
  profileId: string
): { config: LlmProfileRecord | null; apiKey: string } => {
  const shared = readInstanceDefaultLlm();
  if (profileId === INSTANCE_DEFAULT_PROFILE_ID) {
    if (!shared) return { config: null, apiKey: '' };
    return { config: toProxyConfigFromShared(shared), apiKey: shared.apiKey };
  }
  if (profileId) {
    const saved = getLlmProfileById(userId, profileId);
    if (!saved) return { config: null, apiKey: '' };
    return { config: saved, apiKey: decrypt(saved.api_key_encrypted || '') };
  }
  const active = getActiveLlmProfile(userId);
  if (active) {
    return { config: active, apiKey: decrypt(active.api_key_encrypted || '') };
  }
  if (shared) {
    return { config: toProxyConfigFromShared(shared), apiKey: shared.apiKey };
  }
  return { config: null, apiKey: '' };
};

router.get('/profiles', (req: Request, res: Response) => {
  const rows = getLlmProfiles(req.session.userId!);
  const shared = readInstanceDefaultLlm();
  const userProfiles = rows.map((p) => {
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
      isShared: false,
      readOnly: false,
    };
  });
  const hasUserActive = userProfiles.some((p) => p.isActive);
  const profiles = shared
    ? [toPublicInstanceDefaultProfile(shared, !hasUserActive), ...userProfiles]
    : userProfiles;
  if (profiles.length === 0) {
    res.json({ profiles: [], activeProfileId: '' });
    return;
  }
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
    (p): p is Record<string, unknown> =>
      isRecord(p) &&
      p.id !== INSTANCE_DEFAULT_PROFILE_ID &&
      p.isShared !== true &&
      typeof p.apiUrl === 'string' &&
      Boolean(p.apiUrl.trim())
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

  const shared = readInstanceDefaultLlm();
  const targetActiveId = typeof activeProfileId === 'string' ? activeProfileId : '';
  const active =
    prepared.find((p) => p.id === targetActiveId && (p.enabledModels.length || p.model)) ||
    prepared.find((p) => p.id === targetActiveId) ||
    prepared.find((p) => p.enabledModels.length || p.model) ||
    prepared[0] ||
    null;

  if (active && !(shared && targetActiveId === INSTANCE_DEFAULT_PROFILE_ID)) {
    active.isActive = true;
  }

  replaceLlmProfiles(req.session.userId!, prepared);
  const responseActiveId =
    shared && targetActiveId === INSTANCE_DEFAULT_PROFILE_ID
      ? INSTANCE_DEFAULT_PROFILE_ID
      : active?.id || (shared ? INSTANCE_DEFAULT_PROFILE_ID : '');
  res.json({ ok: true, activeProfileId: responseActiveId });
});

router.get('/models', asyncHandler(async (req: Request, res: Response) => {
  const profileId = typeof req.query.profileId === 'string' ? req.query.profileId.trim() : '';
  const { config: saved, apiKey } = resolveProfileForRequest(req.session.userId!, profileId);
  if (profileId && !saved) {
    res.status(404).json({ message: '所选模型服务商不存在或已删除' });
    return;
  }
  const apiUrl = (saved?.api_url || '').trim();
  if (!apiUrl) {
    res.status(400).json({ message: '尚未配置 API 接口地址' });
    return;
  }
  await fetchUpstreamModels(apiUrl, apiKey, res, saved?.provider || '', normalizeCompat(saved?.compat));
}));

router.post('/models/test', asyncHandler(async (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const { apiUrl = '', apiKey = '', model = '', provider = '', profileId = '', compat } = body;
  const url = typeof apiUrl === 'string' ? apiUrl.trim() : '';
  if (!url) {
    res.status(400).json({ message: '请填写 API 接口地址' });
    return;
  }

  const trimmedKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  const safeProfileId = typeof profileId === 'string' ? profileId.trim() : '';
  const resolved = safeProfileId ? resolveProfileForRequest(req.session.userId!, safeProfileId) : { config: null, apiKey: '' };
  let key = trimmedKey;
  if (!key && body.clearApiKey !== true && resolved.config && resolved.apiKey) {
    if (!isSameOrigin(url, resolved.config.api_url)) {
      res.status(400).json({ message: '接口地址已变更，请重新输入 API Key 后再测试' });
      return;
    }
    key = resolved.apiKey;
  }
  const resolvedCompat = normalizeCompat(compat ?? resolved.config?.compat);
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
}));

router.post('/chat/completions', chatRateLimiter, asyncHandler(async (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const { messages, model = '', think = false, options = {}, profileId = '' } = body;
  const safeProfileId = typeof profileId === 'string' ? profileId.trim() : '';
  const { config, apiKey } = resolveProfileForRequest(req.session.userId!, safeProfileId);
  if (safeProfileId && !config) {
    res.status(404).json({ message: '所选模型服务商不存在或已删除' });
    return;
  }
  if (!config?.api_url) {
    res.status(400).json({ message: '尚未配置模型服务，请先在设置里保存 API 地址' });
    return;
  }
  if (!Array.isArray(messages) || messages.length === 0 || !messages.every(isProtocolMessage)) {
    res.status(400).json({ message: 'messages 不能为空' });
    return;
  }

  const upstreamController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) upstreamController.abort();
  });

  const targetModel = typeof model === 'string' && model.trim() ? model.trim() : config.model;
  const proxy = isAnthropicUpstream(config.api_url, config.provider)
    ? proxyAnthropicNative
    : isOllamaNativeUpstream(config.api_url, config.provider)
    ? proxyOllamaNative
    : isImageGenerationModel(targetModel)
    ? proxyImageGeneration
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
        }
        res.end();
      }
    }
  }
}));

export default router;
