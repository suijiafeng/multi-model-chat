import { useEffect, useMemo, useState } from 'react';
import { getBackendLlmProfiles } from '../apis/llm';
import { DEMO_MODELS } from '../store/llmConfig';

/**
 * 汇总当前可用的服务商与模型分组（兼容 demo / custom / ollama / backend 多 Profile）。
 * 供顶栏 ModelSelector 与消息级「切换模型重试」弹窗复用，避免重复拉取逻辑。
 */
export const useAvailableModels = ({ providerName, config, enabled = true }) => {
  const [remoteModels, setRemoteModels] = useState(null);
  const [backendProfiles, setBackendProfiles] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!enabled) return undefined;
    if (providerName !== 'ollama' && providerName !== 'backend') {
      setLoadError(false);
      return undefined;
    }
    let cancelled = false;
    setLoadError(false);
    let profileFailed = false;
    let modelsFailed = false;
    const syncError = () => {
      if (!cancelled) {
        setLoadError(profileFailed && (providerName !== 'backend' || modelsFailed));
      }
    };
    if (providerName === 'backend') {
      getBackendLlmProfiles()
        .then((res) => {
          if (cancelled) return;
          const list = Array.isArray(res?.data?.profiles) ? res.data.profiles : [];
          if (list.length > 0) {
            setBackendProfiles(list);
          }
        })
        .catch(() => {
          profileFailed = true;
          syncError();
        });
    }
    import('../apis/models').then(({ getModels }) =>
      getModels()
        .then((res) => {
          const ids = (res?.data?.data || []).map((m) => m.id).filter(Boolean);
          if (!cancelled && ids.length) setRemoteModels(ids);
        })
        .catch(() => {
          modelsFailed = true;
          if (providerName !== 'backend') profileFailed = true;
          syncError();
        })
    );
    return () => {
      cancelled = true;
    };
  }, [enabled, providerName, config.backendActiveProfileId, config.currentModel, reloadTick]);

  const customGroups = useMemo(() => {
    if (providerName === 'custom') {
      return (config.profiles || [])
        .map((p) => ({ ...p, displayModels: p.enabledModels || [] }))
        .filter((p) => p.displayModels.length > 0);
    }
    if (providerName === 'backend' && backendProfiles?.length) {
      return backendProfiles
        .map((p) => ({
          ...p,
          displayModels: p.enabledModels?.length ? p.enabledModels : p.model ? [p.model] : [],
        }))
        .filter((p) => p.displayModels.length > 0);
    }
    return null;
  }, [providerName, config.profiles, backendProfiles]);

  const flatModels = useMemo(() => {
    if (customGroups) return null;
    if (providerName === 'custom') return null;
    if (providerName === 'demo') return DEMO_MODELS;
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
    loadError,
    reload,
  };
};
