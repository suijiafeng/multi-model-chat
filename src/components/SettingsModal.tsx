import { useState, useEffect, useRef } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import { isMissingRequiredApiKey } from '../hooks/useAvailableModels';
import {
  getConfig,
  saveConfig,
  saveProfiles,
  ensureKeyCacheReady,
  isServerAccountSession,
} from '../store/llmConfig';
import { getBackendLlmProfiles, saveBackendLlmProfiles } from '../apis/llm';
import { refreshBackendProfiles } from '../store/backendProfiles';
import { USE_LOCAL_DATA } from '../constants';
import { PROVIDER_PRESETS, type ProviderPreset, type VendorPreset } from '../constants/providerPresets';
import { WebCryptoUnavailableError } from '../utils/keyVault';
import { isSameOrigin, normalizeCompat } from '../../shared/llmProtocol';
import { filterChatModels } from '../utils/modelList';
import { toast } from '../utils/toast';
import { parseJson } from '../utils/storage';
import { getErrorMessage, getErrorStatus, isRecord, type LlmProfile, type ReasoningEffort } from '../types';
import AddProviderPane from './settings/AddProviderPane';
import GenerationParamsPane from './settings/GenerationParamsPane';
import ProviderEditorPane from './settings/ProviderEditorPane';
import SettingsNav, { type SettingsPane } from './settings/SettingsNav';
import {
  backendProfileAdapter,
  directProfileAdapter,
  runConnectionProbe,
} from './settings/profileAdapters';
import {
  getResponseErrorDetail,
  newCustomId,
  newHostedId,
  normalizeVendorUrl,
  snapshotOf,
  toProfileProvider,
} from './settings/settingsHelpers';
import { Button, ConfirmDialog, Dialog } from './ui';

interface ModalNotice {
  kind: 'warning' | 'error';
  text: string;
}

export interface SettingsModalProps {
  isOpen: boolean;
  initialPane?: SettingsPane;
  onClose: () => void;
}

const SettingsModal = ({ isOpen, initialPane = 'provider', onClose }: SettingsModalProps) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const isHostedMode = isServerAccountSession();

  const [profiles, setProfiles] = useState<LlmProfile[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [activePane, setActivePane] = useState<SettingsPane>('provider');
  const [contextTokens, setContextTokens] = useState(8000);
  const [autoCompress, setAutoCompress] = useState(false);
  const [compressThreshold, setCompressThreshold] = useState(0.8);
  const [think, setThink] = useState(false);
  const [temperature, setTemperature] = useState<number | null>(null);
  const [topP, setTopP] = useState<number | null>(null);
  const [maxTokens, setMaxTokens] = useState<number | null>(null);
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>('medium');
  const [testState, setTestState] = useState<'idle' | 'testing' | 'ok' | 'fail'>('idle');
  const [testMessage, setTestMessage] = useState('');
  const [modelsAutoLoading, setModelsAutoLoading] = useState(false);
  const lastFetchSigRef = useRef<Map<string, string>>(new Map());
  const [baseline, setBaseline] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [notice, setNotice] = useState<ModalNotice | null>(null);
  const verifyAbortRef = useRef<AbortController | null>(null);

  const [backendProfiles, setBackendProfiles] = useState<LlmProfile[]>([]);
  const [backendActiveId, setBackendActiveId] = useState('');
  const [backendLoading, setBackendLoading] = useState(false);
  const [backendLoadError, setBackendLoadError] = useState('');
  const [backendReloadTick, setBackendReloadTick] = useState(0);
  const [saving, setSaving] = useState(false);

  const selected = profiles.find((p) => p.id === selectedId) || null;
  const selectedBackend =
    backendProfiles.find((p) => p.id === backendActiveId) || backendProfiles[0] || null;
  const provider = isHostedMode ? 'backend' : 'custom';
  const activeAdapter = isHostedMode ? backendProfileAdapter : directProfileAdapter;
  const activeProfile = isHostedMode ? selectedBackend : selected;
  const nothingConfigured = isHostedMode
    ? !backendProfiles.some((p) => p.apiUrl?.trim())
    : !profiles.some((p) => p.apiUrl?.trim());

  const effectiveKey = (profile: LlmProfile): string => {
    if (profile.clearApiKey) return '';
    const typed = (profile.apiKey || '').trim();
    if (typed) return typed;
    if (!profile.hasApiKey) return '';
    const saved = getConfig().profiles.find((p) => p.id === profile.id);
    if (!saved?.apiKey || !isSameOrigin(profile.apiUrl, saved.apiUrl)) return '';
    return saved.apiKey;
  };

  const resolveAdapterKey = async (profile: LlmProfile): Promise<string> => {
    if (isHostedMode) {
      return profile.clearApiKey ? '' : profile.apiKey?.trim() || '';
    }
    await ensureKeyCacheReady();
    return effectiveKey(profile);
  };

  useEffect(() => {
    if (!isOpen) return;
    const config = getConfig();
    const nextProfiles: LlmProfile[] = config.profiles.map((p) => ({
      ...p,
      apiKey: '',
      compat: normalizeCompat(p.compat),
      hasApiKey: Boolean(p.hasApiKey),
      apiKeyMask: p.apiKeyMask || '',
      clearApiKey: false,
    }));
    const hosted = isServerAccountSession();
    const nextSelectedId = config.activeProfileId || nextProfiles[0]?.id || '';
    setProfiles(nextProfiles);
    setSelectedId(nextSelectedId);
    setActivePane(initialPane);
    setContextTokens(config.contextTokens || 8000);
    setAutoCompress(Boolean(config.autoCompress));
    setCompressThreshold(config.compressThreshold ?? 0.8);
    setThink(Boolean(config.think));
    setTemperature(config.temperature ?? null);
    setTopP(config.topP ?? null);
    setMaxTokens(config.maxTokens ?? null);
    setReasoningEffort(config.reasoningEffort || 'medium');
    setTestState('idle');
    setTestMessage('');
    setNotice(null);
    setDiscardOpen(false);
    setBackendLoadError('');
    setBaseline(
      snapshotOf({
        provider: hosted ? 'backend' : 'custom',
        contextTokens: config.contextTokens || 8000,
        autoCompress: Boolean(config.autoCompress),
        compressThreshold: config.compressThreshold ?? 0.8,
        think: Boolean(config.think),
        temperature: config.temperature ?? null,
        topP: config.topP ?? null,
        maxTokens: config.maxTokens ?? null,
        reasoningEffort: config.reasoningEffort || 'medium',
        selectedId: nextSelectedId,
        profiles: nextProfiles,
        backendActiveId,
        backendProfiles,
      })
    );
    lastFetchSigRef.current = new Map();

    let cancelled = false;
    if (hosted && !USE_LOCAL_DATA) {
      setBackendLoading(true);
      getBackendLlmProfiles()
        .then((res) => {
          if (cancelled) return;
          const loaded: LlmProfile[] = (res.data?.profiles || []).map((p) => {
            const isShared = Boolean(p.isShared);
            return {
              id: p.id,
              name: p.name || 'Custom',
              provider: toProfileProvider(p.provider),
              apiUrl: p.apiUrl || '',
              apiKey: '',
              apiKeyMask: p.apiKeyMask || '',
              hasApiKey: Boolean(p.hasApiKey),
              clearApiKey: false,
              models: Array.isArray(p.models) ? p.models : [],
              enabledModels: Array.isArray(p.enabledModels) ? p.enabledModels : [],
              model: p.model || '',
              compat: normalizeCompat(p.compat),
              isShared,
              readOnly: Boolean(p.readOnly || isShared),
            };
          });
          const activeId = res.data?.activeProfileId || loaded[0]?.id || '';
          setBackendProfiles(loaded);
          setBackendActiveId(activeId);
          setBaseline((prev) => {
            if (prev === null) return prev;
            const obj = parseJson(prev);
            if (!isRecord(obj)) return prev;
            return JSON.stringify({
              ...obj,
              backend: {
                backendActiveId: activeId,
                backendProfiles: loaded.map((p) => ({
                  id: p.id,
                  name: p.name,
                  provider: p.provider,
                  compat: normalizeCompat(p.compat),
                  apiUrl: p.apiUrl,
                  apiKey: '',
                  clearApiKey: false,
                  models: p.models,
                  enabledModels: p.enabledModels,
                  model: p.model,
                })),
              },
            });
          });
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          setBackendLoadError(
            getErrorStatus(error) === 401
              ? t('set.loginFirstForBackend')
              : t('set.backendLoadFailed', { msg: getResponseErrorDetail(error, '') })
          );
        })
        .finally(() => {
          if (!cancelled) setBackendLoading(false);
        });
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, backendReloadTick]);

  useEffect(() => {
    verifyAbortRef.current?.abort();
    setTestState('idle');
    setTestMessage('');
  }, [selectedId, backendActiveId, isOpen]);

  const formSnapshot = snapshotOf({
    provider,
    contextTokens,
    autoCompress,
    compressThreshold,
    think,
    temperature,
    topP,
    maxTokens,
    reasoningEffort,
    selectedId,
    profiles,
    backendActiveId,
    backendProfiles,
  });
  const dirty = baseline !== null && baseline !== formSnapshot;

  const resetTest = (clearMsg?: boolean) => {
    setTestState('idle');
    if (clearMsg) setTestMessage('');
  };

  const patchActiveProfile = (patch: Partial<LlmProfile>) => {
    if (isHostedMode) {
      if (selectedBackend?.readOnly || selectedBackend?.isShared) return;
      const targetId = selectedBackend?.id || backendActiveId;
      setBackendProfiles((prev) => prev.map((p) => (p.id === targetId ? { ...p, ...patch } : p)));
    } else {
      setProfiles((prev) => prev.map((p) => (p.id === selectedId ? { ...p, ...patch } : p)));
    }
    setNotice(null);
  };

  const applyFetchedModelsToProfile = (targetId: string, ids: string[], pruneModel: boolean) => {
    const list = filterChatModels(ids);
    const updater = (prev: LlmProfile[]) =>
      prev.map((p) => {
        if (p.id !== targetId) return p;
        const enabled = p.enabledModels || [];
        return {
          ...p,
          models: [...new Set([...list, ...enabled])],
          enabledModels: enabled,
          ...(pruneModel ? { model: enabled.includes(p.model) ? p.model : enabled[0] || '' } : {}),
        };
      });
    if (isHostedMode) setBackendProfiles(updater);
    else setProfiles(updater);
  };

  const autoEnableModelOnProfile = (targetId: string, model: string) => {
    const updater = (prev: LlmProfile[]) =>
      prev.map((p) => {
        if (p.id !== targetId || (p.enabledModels || []).length > 0) return p;
        return {
          ...p,
          models: [...new Set([...(p.models || []), model])],
          enabledModels: [model],
          model,
        };
      });
    if (isHostedMode) setBackendProfiles(updater);
    else setProfiles(updater);
  };

  const applyPreset = (preset: ProviderPreset) => {
    const existing = profiles.find((p) => p.id === preset.id);
    if (existing) {
      setSelectedId(existing.id);
    } else {
      setProfiles((prev) => [
        ...prev,
        {
          id: preset.id,
          name: preset.name,
          provider: toProfileProvider(preset.providerType),
          apiFormat: preset.apiFormat || '',
          apiUrl: preset.apiUrl,
          apiKey: '',
          apiKeyMask: '',
          hasApiKey: false,
          clearApiKey: false,
          models: [...preset.fallbackModels],
          enabledModels: [],
          model: '',
          compat: {},
        },
      ]);
      setSelectedId(preset.id);
    }
    resetTest(true);
    setNotice(null);
  };

  const addCustomProfile = () => {
    if (isHostedMode) {
      const id = newHostedId();
      setBackendProfiles((prev) => [
        ...prev,
        {
          id,
          name: t('set.customProviderDefaultName'),
          provider: 'custom',
          apiUrl: '',
          apiKey: '',
          apiKeyMask: '',
          hasApiKey: false,
          clearApiKey: false,
          models: [],
          enabledModels: [],
          model: '',
          compat: {},
        },
      ]);
      setBackendActiveId(id);
    } else {
      const customCount = profiles.filter(
        (p) => !PROVIDER_PRESETS.some((preset) => preset.id === p.id)
      ).length;
      if (customCount >= 10) {
        setNotice({ kind: 'warning', text: t('set.maxCustomProviders') });
        return;
      }
      const id = newCustomId();
      setProfiles((prev) => [
        ...prev,
        {
          id,
          name: t('set.customProviderDefaultName'),
          provider: 'custom',
          apiFormat: '',
          apiUrl: '',
          apiKey: '',
          apiKeyMask: '',
          hasApiKey: false,
          clearApiKey: false,
          models: [],
          enabledModels: [],
          model: '',
          compat: {},
        },
      ]);
      setSelectedId(id);
    }
    setActivePane('provider');
    resetTest(true);
    setNotice(null);
  };

  const removeActiveProfile = () => {
    if (!activeProfile || activeProfile.readOnly || activeProfile.isShared) return;
    const targetId = activeProfile.id;
    if (isHostedMode) {
      setBackendProfiles((prev) => {
        const next = prev.filter((p) => p.id !== targetId);
        setBackendActiveId(next[0]?.id || '');
        return next;
      });
    } else {
      setProfiles((prev) => {
        const next = prev.filter((p) => p.id !== targetId);
        setSelectedId(next[0]?.id || '');
        return next;
      });
    }
    resetTest(true);
    setNotice(null);
  };

  const handleTest = async () => {
    if (!activeProfile) return;
    if (!activeProfile.apiUrl?.trim()) {
      setNotice({ kind: 'warning', text: t('set.fillApiUrlFirst') });
      return;
    }
    const missingKey = isMissingRequiredApiKey({
      apiUrl: activeProfile.apiUrl,
      hasApiKey: Boolean(activeProfile.hasApiKey && !activeProfile.clearApiKey),
      apiKey: activeProfile.apiKey,
      compat: activeProfile.compat,
      isShared: Boolean(activeProfile.isShared),
    });
    if (missingKey) {
      setNotice({ kind: 'warning', text: t('set.fillApiKeyFirst') });
      return;
    }
    if (!(activeProfile.enabledModels?.length || activeProfile.model?.trim())) {
      setNotice({ kind: 'warning', text: t('set.selectModelBeforeTest') });
      return;
    }
    setNotice(null);
    setTestState('testing');
    setTestMessage('');

    verifyAbortRef.current?.abort();
    const controller = new AbortController();
    verifyAbortRef.current = controller;

    const apiKey = await resolveAdapterKey(activeProfile);
    if (controller.signal.aborted) return;

    const preset = !isHostedMode ? PROVIDER_PRESETS.find((p) => p.id === activeProfile.id) : undefined;
    const result = await runConnectionProbe({
      adapter: activeAdapter,
      profile: activeProfile,
      apiKey,
      fallbackModels: preset?.fallbackModels,
      signal: controller.signal,
      t,
    });
    if (!result || controller.signal.aborted) return;

    const isReadOnlyProfile = Boolean(activeProfile.readOnly || activeProfile.isShared);
    if (!isReadOnlyProfile && result.fetchedIds.length > 0) {
      applyFetchedModelsToProfile(activeProfile.id, result.fetchedIds, !isHostedMode);
    }
    if (result.fetchSig) {
      lastFetchSigRef.current.set(`${activeAdapter.mode}:${activeProfile.id}`, result.fetchSig);
    }
    if (!isReadOnlyProfile && result.autoEnableModel) {
      autoEnableModelOnProfile(activeProfile.id, result.autoEnableModel);
    }
    setTestState(result.state);
    setTestMessage(result.message);
  };

  const loadModelsOnDemand = async () => {
    if (!activeProfile || activeProfile.readOnly || activeProfile.isShared || (isHostedMode && USE_LOCAL_DATA)) return;
    if (!activeProfile.apiUrl?.trim()) return;
    const apiKey = await resolveAdapterKey(activeProfile);
    if (
      isMissingRequiredApiKey({
        apiUrl: activeProfile.apiUrl,
        hasApiKey: Boolean(activeProfile.hasApiKey && !activeProfile.clearApiKey),
        apiKey,
        compat: activeProfile.compat,
        isShared: Boolean(activeProfile.isShared),
      })
    ) {
      return;
    }
    const cacheKey = `${activeAdapter.mode}:${activeProfile.id}`;
    const sig = activeAdapter.getFetchSignature(activeProfile, apiKey);
    if (sig === lastFetchSigRef.current.get(cacheKey)) return;

    setModelsAutoLoading(true);
    try {
      const rawIds = await activeAdapter.fetchModels(activeProfile, apiKey);
      lastFetchSigRef.current.set(cacheKey, sig);
      const ids = isHostedMode ? filterChatModels(rawIds) : rawIds;
      if (ids.length > 0) {
        applyFetchedModelsToProfile(activeProfile.id, ids, !isHostedMode);
        setTestState('ok');
        setTestMessage(t('set.modelsFetched', { n: ids.length }));
      }
    } catch (error: unknown) {
      setTestState('fail');
      setTestMessage(
        isHostedMode
          ? t('set.connFailed', { msg: getErrorMessage(error) })
          : t('set.connFailedBrowser', { msg: getErrorMessage(error) })
      );
    } finally {
      setModelsAutoLoading(false);
    }
  };

  const addVendorProfile = (vendor: VendorPreset) => {
    const isOllamaVendor = vendor.providerType === 'ollama';
    const isAnthropicVendor = vendor.providerType === 'anthropic';
    const vendorDisplayName = vendor.i18nKey ? t(vendor.i18nKey) : vendor.name;
    setNotice(null);

    if (isHostedMode) {
      const vUrl = normalizeVendorUrl(vendor.hostedApiUrl, isOllamaVendor);
      const existing = backendProfiles.find((p) => {
        if (p.readOnly || p.isShared) return false;
        const pUrl = normalizeVendorUrl(p.apiUrl, isOllamaVendor);
        return (
          pUrl === vUrl &&
          (isOllamaVendor
            ? p.provider === 'ollama' || pUrl.includes(':11434')
            : isAnthropicVendor
              ? p.provider === 'anthropic' || pUrl.includes('api.anthropic.com')
              : (p.provider || 'custom') === (vendor.providerType || 'custom'))
        );
      });
      if (existing) {
        setBackendActiveId(existing.id);
      } else {
        const id = newHostedId();
        setBackendProfiles((prev) => [
          ...prev,
          {
            id,
            name: vendorDisplayName,
            provider: toProfileProvider(vendor.providerType),
            apiUrl: vendor.hostedApiUrl,
            apiKey: '',
            apiKeyMask: '',
            hasApiKey: false,
            clearApiKey: false,
            models: [],
            enabledModels: [],
            model: '',
            compat: {},
          },
        ]);
        setBackendActiveId(id);
      }
      setActivePane('provider');
      resetTest(true);
      return;
    }

    const normVendorUrl = normalizeVendorUrl(vendor.apiUrl, isOllamaVendor);
    const matchingPreset = PROVIDER_PRESETS.find(
      (preset) =>
        normalizeVendorUrl(preset.apiUrl, isOllamaVendor) === normVendorUrl &&
        (preset.apiFormat || '') === (vendor.apiFormat || '') &&
        (preset.providerType || 'custom') === (vendor.providerType || 'custom')
    );
    const existing = profiles.find((p) => {
      if (p.id === vendor.id) return true;
      const pUrl = normalizeVendorUrl(p.apiUrl, isOllamaVendor);
      if (matchingPreset && p.id === matchingPreset.id) {
        return (
          pUrl === normVendorUrl &&
          (p.apiFormat || '') === (vendor.apiFormat || '') &&
          (!isOllamaVendor || !p.provider || p.provider === 'ollama')
        );
      }
      return (
        Boolean(pUrl) &&
        pUrl === normVendorUrl &&
        (p.apiFormat || '') === (vendor.apiFormat || '') &&
        (!isOllamaVendor || p.provider === 'ollama' || p.id === 'ollama' || pUrl.includes(':11434'))
      );
    });
    if (existing) {
      setSelectedId(existing.id);
    } else if (matchingPreset && !profiles.some((p) => p.id === matchingPreset.id)) {
      applyPreset(matchingPreset);
    } else {
      const customCount = profiles.filter(
        (p) => !PROVIDER_PRESETS.some((preset) => preset.id === p.id)
      ).length;
      if (customCount >= 10) {
        setNotice({ kind: 'warning', text: t('set.maxCustomProviders') });
        return;
      }
      setProfiles((prev) => [
        ...prev,
        {
          id: vendor.id,
          name: vendorDisplayName,
          provider: toProfileProvider(vendor.providerType),
          apiFormat: vendor.apiFormat || '',
          apiUrl: vendor.apiUrl,
          apiKey: '',
          apiKeyMask: '',
          hasApiKey: false,
          clearApiKey: false,
          models: [],
          enabledModels: [],
          model: '',
          compat: {},
        },
      ]);
      setSelectedId(vendor.id);
    }
    setActivePane('provider');
    resetTest(true);
  };

  const handleSave = async () => {
    if (saving || (isHostedMode && (backendLoading || Boolean(backendLoadError)))) return;
    setNotice(null);
    setSaving(true);
    try {
      const sharedParams = {
        contextTokens: contextTokens || 8000,
        autoCompress: Boolean(autoCompress),
        compressThreshold: compressThreshold ?? 0.8,
        think,
        temperature,
        topP,
        maxTokens,
        reasoningEffort,
      };

      if (provider === 'custom') {
        const validProfiles = profiles
          .map((p) => ({ ...p, models: (p.models || []).map((m) => m.trim()).filter(Boolean) }))
          .filter((p) => p.apiUrl?.trim());
        if (validProfiles.length === 0) {
          await saveProfiles([], '');
          saveConfig({
            provider: USE_LOCAL_DATA ? 'custom' : 'backend',
            currentModel: '',
            ...sharedParams,
          });
          toast.success(t('settingsSaved'));
          setBaseline(formSnapshot);
          onClose();
          return;
        }
        await ensureKeyCacheReady();
        const savedConfigProfiles = getConfig().profiles || [];
        for (const p of validProfiles) {
          if (!p.clearApiKey && !(p.apiKey || '').trim() && p.hasApiKey) {
            const prev = savedConfigProfiles.find((sp) => sp.id === p.id);
            if (prev?.hasApiKey && !isSameOrigin(p.apiUrl, prev.apiUrl)) {
              setNotice({ kind: 'warning', text: t('set.apiUrlOriginChangedKeyRequired', { name: p.name }) });
              return;
            }
          }
        }
        const normalized = validProfiles.map((p) => {
          const enabled = (p.enabledModels || []).filter((m) => p.models.includes(m));
          const resolvedKey = effectiveKey(p);
          const preserveApiKey = Boolean(
            !p.clearApiKey && !(p.apiKey || '').trim() && p.hasApiKey && !resolvedKey
          );
          return {
            ...p,
            apiKey: resolvedKey,
            preserveApiKey,
            enabledModels: enabled,
            model: enabled.includes(p.model) ? p.model : enabled[0] || '',
          };
        });
        const active =
          normalized.find((p) => p.id === selectedId && p.enabledModels.length) ||
          normalized.find((p) => p.enabledModels.length) ||
          null;
        const selectedHasKeyWithoutModel = Boolean(
          selected &&
            selected.apiUrl?.trim() &&
            selected.apiKey?.trim() &&
            !selected.enabledModels?.length
        );
        if (
          selectedHasKeyWithoutModel ||
          (active === null && normalized.some((p) => p.apiKey || p.preserveApiKey))
        ) {
          setNotice({ kind: 'warning', text: t('set.selectModelBeforeSave') });
          return;
        }
        try {
          await saveProfiles(normalized, active?.id || '');
        } catch (error: unknown) {
          setNotice({
            kind: 'error',
            text: t(error instanceof WebCryptoUnavailableError ? 'secureChatRequired' : 'set.saveLocallyFailed'),
          });
          return;
        }
        saveConfig(
          active
            ? { provider: 'custom', model: active.model, currentModel: active.model, ...sharedParams }
            : { provider: USE_LOCAL_DATA ? 'custom' : 'backend', currentModel: '', ...sharedParams }
        );
      } else if (provider === 'backend') {
        const validHosted = backendProfiles
          .map((p) => {
            const models = [...new Set((p.models || []).map((m) => m.trim()).filter(Boolean))];
            const enabled = (p.enabledModels || []).filter((m) => models.includes(m));
            const fallbackModel = (p.model || '').trim() || enabled[0] || '';
            const mergedModels =
              fallbackModel && !models.includes(fallbackModel) ? [...models, fallbackModel] : models;
            const mergedEnabled = enabled.length ? enabled : fallbackModel ? [fallbackModel] : [];
            return {
              ...p,
              apiUrl: (p.apiUrl || '').trim(),
              apiKey: p.clearApiKey ? '' : (p.apiKey || '').trim(),
              models: mergedModels,
              enabledModels: mergedEnabled,
              model: mergedEnabled.includes(p.model) ? p.model : mergedEnabled[0] || '',
            };
          })
          .filter((p) => p.apiUrl);

        if (validHosted.length === 0) {
          setNotice({ kind: 'warning', text: t('set.fillApiUrl') });
          return;
        }
        const activeHosted =
          validHosted.find((p) => p.id === backendActiveId && p.enabledModels.length) ||
          validHosted.find((p) => p.enabledModels.length) ||
          null;
        if (!activeHosted) {
          setNotice({ kind: 'warning', text: t('set.fillModelName') });
          return;
        }
        let savedRes;
        try {
          savedRes = await saveBackendLlmProfiles({
            profiles: validHosted,
            activeProfileId: activeHosted.id,
          });
        } catch (error: unknown) {
          setNotice({
            kind: 'error',
            text: t('set.saveToServerFailed', { msg: getResponseErrorDetail(error, '') }),
          });
          return;
        }
        saveConfig({
          provider: 'backend',
          backendActiveProfileId: savedRes?.data?.activeProfileId || activeHosted.id,
          currentModel: activeHosted.model,
          model: activeHosted.model,
          ...sharedParams,
        });
        void refreshBackendProfiles();
      }
      toast.success(t('settingsSaved'));
      setBaseline(formSnapshot);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleRequestClose = () => {
    if (!dirty) {
      onClose();
      return;
    }
    setDiscardOpen(true);
  };

  const activeProviderId = isHostedMode ? selectedBackend?.id || '' : selectedId;
  const pane: SettingsPane =
    activePane === 'provider' && !activeProviderId && !backendLoading && !backendLoadError
      ? 'add'
      : activePane;
  const selectedPreset =
    !isHostedMode && selected ? PROVIDER_PRESETS.find((p) => p.id === selected.id) : null;
  const providerChips = (isHostedMode ? backendProfiles : profiles).map((profile) => {
    const preset = !isHostedMode ? PROVIDER_PRESETS.find((p) => p.id === profile.id) : null;
    const requiresKey = isMissingRequiredApiKey({
      apiUrl: profile.apiUrl,
      compat: profile.compat,
      isShared: Boolean(profile.isShared),
    });
    return {
      id: profile.id,
      name: preset?.i18nKey ? t(preset.i18nKey) : profile.name || t('set.customProviderDefaultName'),
      hasKey: Boolean(profile.apiKey?.trim() || (profile.hasApiKey && !profile.clearApiKey)),
      requiresKey,
      enabledCount: profile.enabledModels?.length || (isHostedMode && profile.model ? 1 : 0),
      isShared: Boolean(profile.isShared),
    };
  });

  const handleSelectChip = (id: string) => {
    setActivePane('provider');
    setNotice(null);
    if (isHostedMode) setBackendActiveId(id);
    else setSelectedId(id);
    resetTest(true);
  };

  const noticeClass = notice?.kind === 'error' ? classes.errorNotice : classes.warnNotice;

  return (
    <>
      <Dialog
        open={isOpen}
        onClose={handleRequestClose}
        lightDismiss={false}
        closeOnEsc={!dirty}
        onCancelBlocked={handleRequestClose}
        splitBody
        widthClass="max-w-[780px]"
        title={t('settings')}
        footer={
          <div className="flex items-center justify-between gap-3">
            {dirty || !nothingConfigured ? (
              <span className={`inline-flex items-center gap-1.5 text-xs ${dirty ? classes.accentText : classes.mutedText}`}>
                {!dirty && <CheckCircle2 size={13} strokeWidth={1.6} />}
                {dirty ? t('set.unsaved') : t('set.saved')}
              </span>
            ) : (
              <span />
            )}
            <span className="flex items-center gap-2">
              <Button onClick={handleRequestClose} disabled={saving}>
                {t('cancel')}
              </Button>
              <Button
                variant="primary"
                loading={saving}
                onClick={() => void handleSave()}
                disabled={!dirty || saving || (isHostedMode && (backendLoading || Boolean(backendLoadError)))}
              >
                {t('save')}
              </Button>
            </span>
          </div>
        }
      >
        <div className="flex min-h-0 flex-col sm:flex-row sm:h-[min(68dvh,544px)]">
          <SettingsNav
            providerChips={providerChips}
            activePane={pane}
            selectedId={activeProviderId}
            isHostedMode={isHostedMode}
            backendLoading={backendLoading}
            onSelectChip={handleSelectChip}
            onSelectPane={(nextPane) => {
              setNotice(null);
              setActivePane(nextPane);
            }}
          />

          <div
            key={`${pane}:${activeProviderId}`}
            className="flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain p-4 sm:p-5"
          >
            {notice && (
              <div role="alert" className={`mb-3 rounded-[10px] border px-3 py-2 text-xs leading-5 ${noticeClass}`}>
                {notice.text}
              </div>
            )}

            {pane === 'generation' ? (
              <GenerationParamsPane
                contextTokens={contextTokens}
                setContextTokens={setContextTokens}
                autoCompress={autoCompress}
                setAutoCompress={setAutoCompress}
                compressThreshold={compressThreshold}
                setCompressThreshold={setCompressThreshold}
                think={think}
                setThink={setThink}
                reasoningEffort={reasoningEffort}
                setReasoningEffort={setReasoningEffort}
                temperature={temperature}
                setTemperature={setTemperature}
                topP={topP}
                setTopP={setTopP}
                maxTokens={maxTokens}
                setMaxTokens={setMaxTokens}
                disabled={nothingConfigured || (isHostedMode && backendLoading) || saving}
              />
            ) : pane === 'add' ? (
              <AddProviderPane
                onAddVendor={addVendorProfile}
                onAddCustom={addCustomProfile}
              />
            ) : (
              <ProviderEditorPane
                mode={activeAdapter.mode}
                isOpen={isOpen}
                profile={activeProfile}
                preset={selectedPreset}
                canDelete={
                  isHostedMode
                    ? !activeProfile?.readOnly && !activeProfile?.isShared && backendProfiles.length > 1
                    : true
                }
                disabled={(isHostedMode && backendLoading) || saving}
                loadError={isHostedMode ? backendLoadError : ''}
                onRetryLoad={isHostedMode ? () => setBackendReloadTick((n) => n + 1) : undefined}
                testState={testState}
                testMessage={testMessage}
                modelsLoading={modelsAutoLoading}
                onPatch={patchActiveProfile}
                onDelete={removeActiveProfile}
                onResetTest={resetTest}
                onOpenModels={() => void loadModelsOnDemand()}
                onTest={() => void handleTest()}
              />
            )}
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        open={discardOpen}
        title={t('set.discardTitle')}
        content={t('set.discardContent')}
        okText={t('set.discardOk')}
        cancelText={t('set.keepEditing')}
        danger
        onCancel={() => setDiscardOpen(false)}
        onConfirm={() => {
          setDiscardOpen(false);
          onClose();
        }}
      />
    </>
  );
};

export default SettingsModal;
