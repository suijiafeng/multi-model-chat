import { maskApiKey } from '../../shared/llmProtocol.js';
import { parseUpstreamUrl } from './upstreamUrl.js';
import { isServerProviderType, type LlmProfileRecord, type ServerProviderType } from './types.js';

export const INSTANCE_DEFAULT_PROFILE_ID = 'instance-default';

export interface InstanceDefaultLlm {
  id: typeof INSTANCE_DEFAULT_PROFILE_ID;
  name: string;
  provider: ServerProviderType;
  apiUrl: string;
  apiKey: string;
  models: string[];
  enabledModels: string[];
  model: string;
}

export const readInstanceDefaultLlm = (): InstanceDefaultLlm | null => {
  const rawUrl = process.env.DEFAULT_LLM_API_URL?.trim() || '';
  if (!rawUrl) return null;

  let normalizedUrl: string;
  try {
    normalizedUrl = parseUpstreamUrl(rawUrl).toString();
  } catch {
    return null;
  }

  const rawProvider = process.env.DEFAULT_LLM_PROVIDER?.trim().toLowerCase() || 'custom';
  const provider: ServerProviderType = isServerProviderType(rawProvider) ? rawProvider : 'custom';
  const models = [
    ...new Set(
      (process.env.DEFAULT_LLM_MODELS || '')
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean)
    ),
  ];
  const explicitModel = process.env.DEFAULT_LLM_MODEL?.trim() || '';
  if (explicitModel && !models.includes(explicitModel)) {
    models.unshift(explicitModel);
  }
  const model = explicitModel || models[0] || '';
  const name = process.env.DEFAULT_LLM_NAME?.trim() || '公司默认模型';
  const apiKey = process.env.DEFAULT_LLM_API_KEY?.trim() || '';

  return {
    id: INSTANCE_DEFAULT_PROFILE_ID,
    name,
    provider,
    apiUrl: normalizedUrl,
    apiKey,
    models,
    enabledModels: models,
    model,
  };
};

export const toPublicInstanceDefaultProfile = (shared: InstanceDefaultLlm, isActive: boolean) => ({
  id: shared.id,
  name: shared.name,
  provider: shared.provider,
  apiUrl: shared.apiUrl,
  hasApiKey: Boolean(shared.apiKey),
  apiKeyMask: maskApiKey(shared.apiKey),
  models: shared.models,
  enabledModels: shared.enabledModels,
  model: shared.model,
  compat: {},
  isActive,
  isShared: true,
  readOnly: true,
});

export const toProxyConfigFromShared = (shared: InstanceDefaultLlm): LlmProfileRecord => ({
  id: shared.id,
  userId: '',
  name: shared.name,
  provider: shared.provider,
  api_url: shared.apiUrl,
  api_key_encrypted: '',
  models: shared.models,
  enabledModels: shared.enabledModels,
  model: shared.model,
  compat: {},
  isActive: true,
  updatedAt: '',
});
