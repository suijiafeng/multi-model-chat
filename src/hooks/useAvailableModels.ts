import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  fetchBackendProfiles,
  refreshBackendProfiles,
  useBackendProfiles,
} from '../store/backendProfiles';
import { filterChatModels } from '../utils/modelList';
import { VENDOR_PRESETS } from '../constants/providerPresets';
import type { LlmConfig, LlmProfile, ProviderMode } from '../types';

const KEY_REQUIRED_HOSTS = new Set(
  VENDOR_PRESETS.filter((v) => v.providerType !== 'ollama')
    .map((v) => {
      try {
        return new URL(v.apiUrl).hostname.toLowerCase();
      } catch {
        return '';
      }
    })
    .filter(Boolean)
);

export const isMissingRequiredApiKey = (profile: {
  apiUrl?: string;
  hasApiKey?: boolean;
  apiKey?: string;
  compat?: LlmProfile['compat'];
  isShared?: boolean;
}): boolean => {
  if (profile.isShared) return false;
  if (profile.hasApiKey || Boolean(profile.apiKey?.trim())) return false;
  if (profile.compat?.authType === 'none') return false;
  if (!profile.apiUrl?.trim()) return false;
  try {
    const host = new URL(profile.apiUrl.trim()).hostname.toLowerCase();
    return KEY_REQUIRED_HOSTS.has(host);
  } catch {
    return false;
  }
};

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
  missingKey?: boolean;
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
  const backendState = useBackendProfiles();
  const [remoteModels, setRemoteModels] = useState<string[] | null>(null);
  const [remoteModelsError, setRemoteModelsError] = useState(false);
  const [fallbackTick, setFallbackTick] = useState(0);

  useEffect(() => {
    setRemoteModels(null);
    setRemoteModelsError(false);
  }, [providerName, config.backendActiveProfileId]);

  useEffect(() => {
    if (!enabled || providerName !== 'backend') return;
    if (!backendState.settled && !backendState.loading) {
      void fetchBackendProfiles();
    }
  }, [enabled, providerName, backendState.settled, backendState.loading]);

  const backendProfiles = providerName === 'backend' ? backendState.profiles : null;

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
          missingKey: isMissingRequiredApiKey(p),
          displayModels: p.enabledModels || [],
        }))
        .filter((p) => p.displayModels.length > 0);
    }
    if (providerName === 'backend' && backendProfiles !== null) {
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
          missingKey: isMissingRequiredApiKey(p),
          displayModels: p.enabledModels?.length ? p.enabledModels : p.model ? [p.model] : [],
        }))
        .filter((p) => p.displayModels.length > 0);
    }
    return null;
  }, [providerName, config.profiles, backendProfiles]);

  // 仅当服务端已配服务商地址但尚未勾选任何模型时，才按需回退拉取 /llm/models
  const needsFallbackModels = Boolean(
    enabled &&
      providerName === 'backend' &&
      backendState.settled &&
      !backendState.error &&
      backendProfiles &&
      backendProfiles.some((p) => Boolean(p.apiUrl?.trim())) &&
      (!customGroups || customGroups.length === 0)
  );

  useEffect(() => {
    if (!needsFallbackModels) return undefined;
    let cancelled = false;
    setRemoteModelsError(false);
    void import('../apis/models')
      .then(({ getModels }) => getModels(config.backendActiveProfileId || ''))
      .then((res) => {
        if (cancelled) return;
        const ids = filterChatModels(
          (res?.data?.data || [])
            .map((m) => m.id)
            .filter((id): id is string => typeof id === 'string' && Boolean(id))
        );
        setRemoteModels(ids.length ? ids : null);
      })
      .catch(() => {
        if (!cancelled) setRemoteModelsError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [needsFallbackModels, config.backendActiveProfileId, fallbackTick]);

  const effectiveGroups = useMemo<ModelGroup[] | null>(() => {
    if (providerName === 'backend' && customGroups && customGroups.length === 0 && remoteModels?.length) {
      return null;
    }
    return customGroups;
  }, [providerName, customGroups, remoteModels]);

  const flatModels = useMemo<string[] | null>(() => {
    if (effectiveGroups !== null) return null;
    if (providerName === 'custom') return null;
    if (providerName === 'backend') {
      return remoteModels || [];
    }
    return remoteModels || config.models || [];
  }, [effectiveGroups, providerName, remoteModels, config.models]);

  const activeProfileId =
    providerName === 'backend'
      ? config.backendActiveProfileId || backendState.activeProfileId || effectiveGroups?.[0]?.id || ''
      : config.activeProfileId || '';

  const activeProfileName = useMemo(() => {
    if (!effectiveGroups || effectiveGroups.length <= 1) return '';
    return effectiveGroups.find((g) => g.id === activeProfileId)?.name || '';
  }, [effectiveGroups, activeProfileId]);

  const reload = useCallback(() => {
    if (providerName !== 'backend') return;
    setFallbackTick((n) => n + 1);
    void refreshBackendProfiles();
  }, [providerName]);

  const loadError =
    providerName === 'backend' &&
    (Boolean(backendState.error) || (needsFallbackModels && remoteModelsError));

  return {
    customGroups: effectiveGroups,
    flatModels,
    activeProfileId,
    activeProfileName,
    providerCount: effectiveGroups?.length || 0,
    loaded: providerName !== 'backend' || backendState.settled,
    loadError,
    reload,
  };
};
