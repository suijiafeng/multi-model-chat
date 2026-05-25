import { isImageGenerationModel, normalizeCompat } from '../../../shared/llmProtocol';
import { testBackendLlmConfig } from '../../apis/llm';
import { filterChatModels, pickProbeModel } from '../../utils/modelList';
import { getErrorMessage, getErrorStatus, type LlmProfile } from '../../types';
import { fetchOpenAiModelIds, probeModelCompletion } from './directClient';
import { getResponseErrorCode, getResponseErrorDetail } from './settingsHelpers';

type TFunc = (key: string, params?: Record<string, string | number>) => string;

export interface ProfileTransportAdapter {
  mode: 'direct' | 'backend';
  getFetchSignature: (profile: LlmProfile, apiKey: string) => string;
  fetchModels: (profile: LlmProfile, apiKey: string, signal?: AbortSignal) => Promise<string[]>;
  probeModel: (
    profile: LlmProfile,
    apiKey: string,
    model: string,
    signal?: AbortSignal
  ) => Promise<number | string>;
  isFatalListError: (error: unknown) => boolean;
}

export const directProfileAdapter: ProfileTransportAdapter = {
  mode: 'direct',
  getFetchSignature: (profile, apiKey) =>
    `${profile.apiUrl.trim()}|${apiKey}|${JSON.stringify(normalizeCompat(profile.compat))}`,
  fetchModels: (profile, apiKey, signal) =>
    fetchOpenAiModelIds(
      profile.apiUrl,
      apiKey,
      profile.apiFormat || profile.provider,
      profile.compat,
      signal
    ),
  probeModel: (profile, apiKey, model, signal) =>
    probeModelCompletion(
      profile.apiUrl,
      apiKey,
      model,
      signal,
      profile.apiFormat || profile.provider,
      profile.compat
    ),
  isFatalListError: () => false,
};

export const backendProfileAdapter: ProfileTransportAdapter = {
  mode: 'backend',
  getFetchSignature: (profile, apiKey) =>
    `${profile.apiUrl.trim()}|${profile.clearApiKey ? 'cleared' : apiKey}|${profile.provider}|${JSON.stringify(normalizeCompat(profile.compat))}`,
  fetchModels: async (profile, apiKey) => {
    const res = await testBackendLlmConfig({
      apiUrl: profile.apiUrl.trim(),
      apiKey: profile.clearApiKey ? '' : apiKey,
      clearApiKey: profile.clearApiKey,
      provider: profile.provider,
      profileId: profile.id,
      compat: normalizeCompat(profile.compat),
    });
    return (res.data?.data || [])
      .map((m) => m.id)
      .filter((id): id is string => typeof id === 'string' && Boolean(id));
  },
  probeModel: async (profile, apiKey, model) => {
    const probe = await testBackendLlmConfig({
      apiUrl: profile.apiUrl.trim(),
      apiKey: profile.clearApiKey ? '' : apiKey,
      clearApiKey: profile.clearApiKey,
      model,
      provider: profile.provider,
      profileId: profile.id,
      compat: normalizeCompat(profile.compat),
    });
    return probe.data?.elapsedMs ?? '?';
  },
  isFatalListError: (error) =>
    getResponseErrorCode(error) === 'UPSTREAM_AUTH_FAILED' || getErrorStatus(error) === 401,
};

export interface ProbeWorkflowResult {
  state: 'ok' | 'fail';
  message: string;
  fetchedIds: string[];
  fetchSig?: string;
  autoEnableModel?: string;
}

export async function runConnectionProbe({
  adapter,
  profile,
  apiKey,
  fallbackModels,
  signal,
  t,
}: {
  adapter: ProfileTransportAdapter;
  profile: LlmProfile;
  apiKey: string;
  fallbackModels?: string[];
  signal?: AbortSignal;
  t: TFunc;
}): Promise<ProbeWorkflowResult | null> {
  let fetchedIds: string[] = [];
  let fetchSig: string | undefined;
  let listError: unknown = null;

  try {
    fetchedIds = await adapter.fetchModels(profile, apiKey, signal);
    if (signal?.aborted) return null;
    if (adapter.mode === 'backend') {
      fetchedIds = filterChatModels(fetchedIds);
    }
    if (fetchedIds.length > 0) {
      fetchSig = adapter.getFetchSignature(profile, apiKey);
    }
  } catch (error: unknown) {
    if (signal?.aborted) return null;
    if (adapter.isFatalListError(error)) {
      return {
        state: 'fail',
        message: t('set.connFailed', { msg: getResponseErrorDetail(error, '') }),
        fetchedIds: [],
      };
    }
    listError = error;
  }

  const modelToProbe = pickProbeModel({
    selectedModel: profile.model,
    enabledModels: profile.enabledModels,
    fetchedIds,
    fallbackModels,
  });

  if (!modelToProbe) {
    if (listError) {
      return {
        state: 'fail',
        message:
          adapter.mode === 'direct'
            ? t('set.connFailedBrowser', { msg: getErrorMessage(listError) })
            : t('set.connFailed', { msg: getResponseErrorDetail(listError, '') }),
        fetchedIds,
        fetchSig,
      };
    }
    return {
      state: 'ok',
      message:
        adapter.mode === 'backend' && fetchedIds.length > 0
          ? t('set.connOkWithModels', { n: fetchedIds.length })
          : t('set.connOkNoModel'),
      fetchedIds,
      fetchSig,
    };
  }

  if (isImageGenerationModel(modelToProbe)) {
    if (listError) {
      return {
        state: 'fail',
        message:
          adapter.mode === 'direct'
            ? t('set.connFailedBrowser', { msg: getErrorMessage(listError) })
            : t('set.connFailed', { msg: getResponseErrorDetail(listError, '') }),
        fetchedIds,
        fetchSig,
      };
    }
    const needAutoEnable = !(profile.enabledModels || []).length;
    return {
      state: 'ok',
      message: t('set.imageModelVerified', { model: modelToProbe }),
      fetchedIds,
      fetchSig,
      autoEnableModel: needAutoEnable ? modelToProbe : undefined,
    };
  }

  try {
    const elapsedMs = await adapter.probeModel(profile, apiKey, modelToProbe, signal);
    if (signal?.aborted) return null;
    const needAutoEnable = !(profile.enabledModels || []).length;
    return {
      state: 'ok',
      message: needAutoEnable
        ? t('set.modelUsableAutoEnabled', { model: modelToProbe, ms: elapsedMs })
        : t('set.modelUsable', { model: modelToProbe, ms: elapsedMs }),
      fetchedIds,
      fetchSig,
      autoEnableModel: needAutoEnable ? modelToProbe : undefined,
    };
  } catch (error: unknown) {
    if (signal?.aborted) return null;
    return {
      state: 'fail',
      message:
        adapter.mode === 'direct'
          ? listError
            ? t('set.connFailedBrowser', { msg: getErrorMessage(error) })
            : t('set.modelCallFailed', { model: modelToProbe, msg: getErrorMessage(error) })
          : t('set.connFailed', { msg: getResponseErrorDetail(error, '') }),
      fetchedIds,
      fetchSig,
    };
  }
}
