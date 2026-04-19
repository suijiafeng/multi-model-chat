import { useEffect, useMemo, useState } from 'react';
import { getBackendLlmProfiles } from '../apis/llm';
import { filterChatModels } from '../utils/modelList';
import type { LlmConfig, LlmProfile, ProviderMode } from '../types';

export interface ModelGroup {
  id: string;
  name: string;
  displayModels: string[];
  provider?: string;
  apiUrl?: string;
  apiFormat?: string;
  compat?: LlmProfile['compat'];
  model?: string;
  enabledModels?: string[];
}

export interface UseAvailableModelsParams {
  providerName: ProviderMode;
  config: LlmConfig;
  enabled?: boolean;
}

export const useAvailableModels = ({
  providerName,
  config,
  enabled = true,
}: UseAvailableModelsParams) => {
  const [remoteModels, setRemoteModels] = useState<string[] | null>(null);
  const [backendProfiles, setBackendProfiles] = useState<Array<Partial<LlmProfile> & { id: string }> | null>(null);
  const [backendSettled, setBackendSettled] = useState(providerName !== 'backend');
  const [loadError, setLoadError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    setRemoteModels(null);
    if (providerName !== 'backend') {
      setBackendProfiles(null);
      setBackendSettled(true);
    }
  }, [providerName, config.backendActiveProfileId]);

  useEffect(() => {
    if (!enabled) return undefined;
    if (providerName !== 'backend') {
      setLoadError(false);
      setBackendSettled(true);
      return undefined;
    }
    let cancelled = false;
    setLoadError(false);
    setBackendSettled(false);
    let profileFailed = false;
    let modelsFailed = false;
    const syncError = () => {
      if (!cancelled) {
        setLoadError(profileFailed && modelsFailed);
      }
    };
    getBackendLlmProfiles()
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res?.data?.profiles) ? res.data.profiles : [];
        setBackendProfiles(list);
      })
      .catch(() => {
        profileFailed = true;
        syncError();
      })
      .finally(() => {
        if (!cancelled) setBackendSettled(true);
      });
    void import('../apis/models')
      .then(({ getModels }) => getModels(config.backendActiveProfileId || ''))
      .then((res) => {
        const ids = filterChatModels(
          (res?.data?.data || [])
            .map((m) => m.id)
            .filter((id): id is string => typeof id === 'string' && Boolean(id))
        );
        if (!cancelled) setRemoteModels(ids.length ? ids : null);
      })
      .catch(() => {
        modelsFailed = true;
        syncError();
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, providerName, config.backendActiveProfileId, config.currentModel, reloadTick]);

  const customGroups = useMemo<ModelGroup[] | null>(() => {
    if (providerName === 'custom') {
      return (config.profiles || [])
        .map((p) => ({
          id: p.id,
          name: p.name,
          provider: p.provider,
          apiUrl: p.apiUrl,
          apiFormat: p.apiFormat,
          compat: p.compat,
          model: p.model,
          enabledModels: p.enabledModels,
          displayModels: p.enabledModels || [],
        }))
        .filter((p) => p.displayModels.length > 0);
    }
    if (providerName === 'backend' && backendProfiles?.length) {
      return backendProfiles
        .map((p) => ({
          id: p.id,
          name: p.name || '',
          provider: p.provider,
          apiUrl: p.apiUrl,
          apiFormat: p.apiFormat,
          compat: p.compat,
          model: p.model,
          enabledModels: p.enabledModels,
          displayModels: p.enabledModels?.length ? p.enabledModels : p.model ? [p.model] : [],
        }))
        .filter((p) => p.displayModels.length > 0);
    }
    return null;
  }, [providerName, config.profiles, backendProfiles]);

  const flatModels = useMemo<string[] | null>(() => {
    if (customGroups) return null;
    if (providerName === 'custom') return null;
    if (providerName === 'backend') {
      return remoteModels || (config.model ? [config.model] : []);
    }
    return remoteModels || config.models || [];
  }, [customGroups, providerName, remoteModels, config.model, config.models]);

  const activeProfileId =
    providerName === 'backend'
      ? config.backendActiveProfileId || customGroups?.[0]?.id || ''
      : config.activeProfileId || '';

  const activeProfileName = useMemo(() => {
    if (!customGroups || customGroups.length <= 1) return '';
    return customGroups.find((g) => g.id === activeProfileId)?.name || '';
  }, [customGroups, activeProfileId]);

  const reload = () => setReloadTick((n) => n + 1);

  return {
    customGroups,
    flatModels,
    activeProfileId,
    activeProfileName,
    providerCount: customGroups?.length || 0,
    loaded: providerName !== 'backend' || backendSettled,
    loadError,
    reload,
  };
};
