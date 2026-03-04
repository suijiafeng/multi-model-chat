import { useState, useEffect, useRef } from 'react';
import { CheckCircle2, ChevronRight, Trash2 } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import {
  getConfig,
  saveConfig,
  saveProfiles,
  ensureKeyCacheReady,
  isServerAccountSession,
} from '../store/llmConfig';
import {
  getBackendLlmProfiles,
  saveBackendLlmProfiles,
  testBackendLlmConfig,
} from '../apis/llm';
import { USE_LOCAL_DATA } from '../constants';
import { PROVIDER_PRESETS, VENDOR_PRESETS, type ProviderPreset, type VendorPreset } from '../constants/providerPresets';
import { WebCryptoUnavailableError } from '../utils/keyVault';
import { normalizeCompat } from '../../shared/llmProtocol';
import { filterChatModels, pickProbeModel } from '../utils/modelList';
import { toast } from '../utils/toast';
import {
  getErrorMessage,
  getErrorStatus,
  isRecord,
  type LlmProfile,
  type ProfileProviderType,
  type ReasoningEffort,
} from '../types';
import { fetchOpenAiModelIds, probeModelCompletion } from './settings/directClient';
import CompatSection from './settings/CompatSection';
import GenerationParamsPane from './settings/GenerationParamsPane';
import { ProviderFields, TestConnection } from './settings/ProviderFields';
import SettingsNav, { type SettingsPane } from './settings/SettingsNav';
import { Button, ConfirmDialog, Dialog, Input, Popconfirm, SegmentedRadio, Select } from './ui';

interface SnapshotInput {
  provider: string;
  contextTokens: number;
  autoCompress: boolean;
  compressThreshold: number;
  think: boolean;
  temperature: number | null;
  topP: number | null;
  maxTokens: number | null;
  reasoningEffort: ReasoningEffort;
  selectedId: string;
  profiles: LlmProfile[];
  backendActiveId: string;
  backendProfiles: LlmProfile[];
}

const snapshotOf = ({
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
}: SnapshotInput): string =>
  JSON.stringify({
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
    profiles: (profiles || []).map((p) => ({
      id: p.id,
      name: p.name,
      provider: p.provider || '',
      apiFormat: p.apiFormat || '',
      compat: normalizeCompat(p.compat),
      apiUrl: p.apiUrl,
      apiKey: p.apiKey,
      clearApiKey: Boolean(p.clearApiKey),
      models: p.models,
      enabledModels: p.enabledModels,
    })),
    backend: {
      backendActiveId,
      backendProfiles: (backendProfiles || []).map((p) => ({
        id: p.id,
        name: p.name,
        provider: p.provider,
        compat: normalizeCompat(p.compat),
        apiUrl: p.apiUrl,
        apiKey: p.apiKey,
        clearApiKey: Boolean(p.clearApiKey),
        models: p.models,
        enabledModels: p.enabledModels,
        model: p.model,
      })),
    },
  });

let customSeq = 0;
const newCustomId = (): string => `custom-${Date.now()}-${customSeq++}`;

const isSameOrigin = (urlA: string, urlB: string): boolean => {
  try {
    return new URL(String(urlA || '')).origin === new URL(String(urlB || '')).origin;
  } catch {
    return false;
  }
};

const normalizeVendorUrl = (url: string, stripV1 = false): string => {
  const clean = String(url || '').trim().replace(/\/+$/, '').toLowerCase();
  return stripV1 ? clean.replace(/\/v1$/, '') : clean;
};

const toProfileProvider = (value: unknown): ProfileProviderType =>
  value === 'custom' || value === 'ollama' || value === 'anthropic' ? value : 'custom';

const getResponseErrorDetail = (error: unknown, fallback: string): string => {
  if (isRecord(error) && isRecord(error.response) && isRecord(error.response.data)) {
    if (typeof error.response.data.message === 'string' && error.response.data.message) {
      return error.response.data.message;
    }
  }
  return getErrorMessage(error, fallback);
};

const getResponseErrorCode = (error: unknown): string | undefined => {
  if (isRecord(error) && isRecord(error.response) && isRecord(error.response.data)) {
    if (typeof error.response.data.code === 'string') return error.response.data.code;
  }
  return undefined;
};

interface ModalNotice {
  kind: 'warning' | 'error';
  text: string;
}

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const SettingsModal = ({ isOpen, onClose }: SettingsModalProps) => {
  const { isDark, classes } = useTheme();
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
  const lastFetchSigRef = useRef(new Map<string, string>());
  const [baseline, setBaseline] = useState<string | null>(null);
  const [notice, setNotice] = useState<ModalNotice | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);

  const verifyAbortRef = useRef<AbortController | null>(null);

  const [backendProfiles, setBackendProfiles] = useState<LlmProfile[]>([]);
  const [backendActiveId, setBackendActiveId] = useState('');
  const [backendLoading, setBackendLoading] = useState(false);
  const [backendLoadError, setBackendLoadError] = useState('');
  const [backendTestState, setBackendTestState] = useState<'idle' | 'testing' | 'ok' | 'fail'>('idle');
  const [backendTestMessage, setBackendTestMessage] = useState('');
  const [backendModelsLoading, setBackendModelsLoading] = useState(false);
  const lastBackendFetchSigRef = useRef(new Map<string, string>());

  const selected = profiles.find((p) => p.id === selectedId) || null;
  const selectedBackend =
    backendProfiles.find((p) => p.id === backendActiveId) || backendProfiles[0] || null;

  const provider = isHostedMode ? 'backend' : 'custom';
  const nothingConfigured =
    provider === 'backend'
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

  useEffect(() => {
    if (!isOpen) return;
    const config = getConfig();
    const nextProfiles: LlmProfile[] = config.profiles.map((p) => ({
      ...p,
      apiKey: '',
      apiKeyMask: p.apiKeyMask || '',
      hasApiKey: Boolean(p.hasApiKey || p.apiKey),
      clearApiKey: false,
      models: [...p.models],
      enabledModels: [...(p.enabledModels || [])],
      compat: normalizeCompat(p.compat),
    }));
    const hosted = isServerAccountSession();
    const nextSelectedId = hosted ? '' : config.activeProfileId || config.profiles[0]?.id || '';
    const nextProvider = hosted ? 'backend' : 'custom';
    setProfiles(nextProfiles);
    setSelectedId(nextSelectedId);
    setActivePane('provider');
    setContextTokens(config.contextTokens);
    setAutoCompress(Boolean(config.autoCompress));
    setCompressThreshold(config.compressThreshold ?? 0.8);
    setThink(config.think);
    setTemperature(config.temperature ?? null);
    setTopP(config.topP ?? null);
    setMaxTokens(config.maxTokens ?? null);
    setReasoningEffort(config.reasoningEffort || 'medium');
    setTestState('idle');
    setTestMessage('');
    setBackendLoadError('');
    setNotice(null);
    setDiscardOpen(false);
    setBaseline(
      snapshotOf({
        provider: nextProvider,
        contextTokens: config.contextTokens,
        autoCompress: Boolean(config.autoCompress),
        compressThreshold: config.compressThreshold ?? 0.8,
        think: config.think,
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
    lastBackendFetchSigRef.current = new Map();

    if (hosted && !USE_LOCAL_DATA) {
      setBackendLoading(true);
      setBackendTestState('idle');
      setBackendTestMessage('');
      getBackendLlmProfiles()
        .then((res) => {
          const loaded: LlmProfile[] = (res.data?.profiles || []).map((p) => ({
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
          }));
          const activeId = res.data?.activeProfileId || loaded[0]?.id || '';
          setBackendProfiles(loaded);
          setBackendActiveId(activeId);
          setBaseline((prev) => {
            if (prev === null) return prev;
            const obj = JSON.parse(prev) as Record<string, unknown>;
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
          setBackendLoadError(
            getErrorStatus(error) === 401
              ? t('set.loginFirstForBackend')
              : t('set.backendLoadFailed', { msg: getResponseErrorDetail(error, '') })
          );
        })
        .finally(() => setBackendLoading(false));
    }
    // Load config only when opening modal; initial backend* values are baseline placeholders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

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

  const updateSelected = (patch: Partial<LlmProfile>) => {
    setProfiles((prev) => prev.map((p) => (p.id === selectedId ? { ...p, ...patch } : p)));
    setNotice(null);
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
    setTestState('idle');
    setTestMessage('');
    setNotice(null);
  };

  const addCustomProfile = () => {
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
    setActivePane('provider');
    setTestState('idle');
    setTestMessage('');
    setNotice(null);
  };

  const removeSelected = () => {
    setProfiles((prev) => {
      const next = prev.filter((p) => p.id !== selectedId);
      setSelectedId(next[0]?.id || '');
      return next;
    });
    setTestState('idle');
    setTestMessage('');
    setNotice(null);
  };

  const applyFetchedModels = (ids: string[]) => {
    const list = filterChatModels(ids);
    setProfiles((prev) =>
      prev.map((p) => {
        if (p.id !== selectedId) return p;
        const enabled = p.enabledModels || [];
        return {
          ...p,
          models: [...new Set([...list, ...enabled])],
          enabledModels: enabled,
          model: enabled.includes(p.model) ? p.model : enabled[0] || '',
        };
      })
    );
  };

  const handleTest = async () => {
    if (!selected) return;
    setTestState('testing');
    setTestMessage('');

    verifyAbortRef.current?.abort();
    const controller = new AbortController();
    verifyAbortRef.current = controller;

    await ensureKeyCacheReady();
    if (controller.signal.aborted) return;
    const apiKey = effectiveKey(selected);
    let fetchedIds: string[] = [];
    let modelsError: unknown = null;
    try {
      fetchedIds = await fetchOpenAiModelIds(
        selected.apiUrl,
        apiKey,
        selected.apiFormat || selected.provider,
        selected.compat,
        controller.signal
      );
      if (controller.signal.aborted) return;
      if (fetchedIds.length > 0) {
        applyFetchedModels(fetchedIds);
        lastFetchSigRef.current.set(
          selected.id,
          `${selected.apiUrl.trim()}|${apiKey}|${JSON.stringify(normalizeCompat(selected.compat))}`
        );
      }
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      modelsError = error;
    }

    const preset = PROVIDER_PRESETS.find((p) => p.id === selected.id);
    const modelToProbe = pickProbeModel({
      selectedModel: selected.model,
      enabledModels: selected.enabledModels,
      fetchedIds,
      fallbackModels: preset?.fallbackModels,
    });
    if (!modelToProbe) {
      if (modelsError) {
        setTestState('fail');
        setTestMessage(t('set.connFailedBrowser', { msg: getErrorMessage(modelsError) }));
      } else {
        setTestState('ok');
        setTestMessage(t('set.connOkNoModel'));
      }
      return;
    }

    try {
      const elapsedMs = await probeModelCompletion(
        selected.apiUrl,
        apiKey,
        modelToProbe,
        controller.signal,
        selected.apiFormat || selected.provider,
        selected.compat
      );
      if (controller.signal.aborted) return;
      const needAutoEnable = !(selected.enabledModels || []).length;
      if (needAutoEnable) {
        const targetId = selected.id;
        setProfiles((prev) =>
          prev.map((p) => {
            if (p.id !== targetId || (p.enabledModels || []).length > 0) return p;
            return {
              ...p,
              models: [...new Set([...(p.models || []), modelToProbe])],
              enabledModels: [modelToProbe],
              model: modelToProbe,
            };
          })
        );
      }
      setTestState('ok');
      setTestMessage(
        needAutoEnable
          ? t('set.modelUsableAutoEnabled', { model: modelToProbe, ms: elapsedMs })
          : t('set.modelUsable', { model: modelToProbe, ms: elapsedMs })
      );
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      setTestState('fail');
      setTestMessage(
        modelsError
          ? t('set.connFailedBrowser', { msg: getErrorMessage(error) })
          : t('set.modelCallFailed', { model: modelToProbe, msg: getErrorMessage(error) })
      );
    }
  };

  useEffect(() => {
    verifyAbortRef.current?.abort();
    setTestState('idle');
    setTestMessage('');
  }, [selectedId, backendActiveId, isOpen]);

  const loadModelsOnDemand = async () => {
    if (provider !== 'custom' || !selected) return;
    const base = selected.apiUrl?.trim();
    if (!base) return;
    await ensureKeyCacheReady();
    const apiKey = effectiveKey(selected);
    const sig = `${base}|${apiKey}|${JSON.stringify(normalizeCompat(selected.compat))}`;
    if (sig === lastFetchSigRef.current.get(selected.id)) return;

    setModelsAutoLoading(true);
    try {
      const ids = await fetchOpenAiModelIds(
        selected.apiUrl,
        apiKey,
        selected.apiFormat || selected.provider,
        selected.compat
      );
      lastFetchSigRef.current.set(selected.id, sig);
      if (ids.length) {
        applyFetchedModels(ids);
        setTestState('ok');
        setTestMessage(t('set.modelsFetched', { n: ids.length }));
      }
    } catch {
      lastFetchSigRef.current.set(selected.id, sig);
    } finally {
      setModelsAutoLoading(false);
    }
  };

  const updateSelectedBackend = (patch: Partial<LlmProfile>) => {
    setBackendProfiles((prev) =>
      prev.map((p) => (p.id === (selectedBackend?.id || backendActiveId) ? { ...p, ...patch } : p))
    );
    setNotice(null);
  };

  const addBackendProfile = () => {
    const id = `hosted-${Date.now()}-${customSeq++}`;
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
    setActivePane('provider');
    setBackendTestState('idle');
    setBackendTestMessage('');
    setNotice(null);
  };

  const removeSelectedBackend = () => {
    if (!selectedBackend) return;
    setBackendProfiles((prev) => {
      const next = prev.filter((p) => p.id !== selectedBackend.id);
      setBackendActiveId(next[0]?.id || '');
      return next;
    });
    setBackendTestState('idle');
    setBackendTestMessage('');
    setNotice(null);
  };

  const loadBackendModelsOnDemand = async () => {
    if (provider !== 'backend' || USE_LOCAL_DATA || !selectedBackend) return;
    const base = selectedBackend.apiUrl?.trim();
    if (!base) return;
    const compatPayload = normalizeCompat(selectedBackend.compat);
    const sig = `${base}|${selectedBackend.clearApiKey ? 'cleared' : selectedBackend.apiKey?.trim() || ''}|${selectedBackend.provider}|${JSON.stringify(compatPayload)}`;
    if (sig === lastBackendFetchSigRef.current.get(selectedBackend.id)) return;

    setBackendModelsLoading(true);
    try {
      const res = await testBackendLlmConfig({
        apiUrl: base,
        apiKey: selectedBackend.clearApiKey ? '' : selectedBackend.apiKey?.trim() || '',
        clearApiKey: selectedBackend.clearApiKey,
        provider: selectedBackend.provider,
        profileId: selectedBackend.id,
        compat: compatPayload,
      });
      lastBackendFetchSigRef.current.set(selectedBackend.id, sig);
      const ids = filterChatModels(
        (res.data?.data || [])
          .map((m) => m.id)
          .filter((id): id is string => typeof id === 'string' && Boolean(id))
      );
      if (ids.length) {
        const targetId = selectedBackend.id;
        setBackendProfiles((prev) =>
          prev.map((p) =>
            p.id === targetId
              ? { ...p, models: [...new Set([...ids, ...(p.enabledModels || [])])] }
              : p
          )
        );
        setBackendTestState('ok');
        setBackendTestMessage(t('set.modelsFetched', { n: ids.length }));
      }
    } catch (error: unknown) {
      setBackendTestState('fail');
      setBackendTestMessage(t('set.connFailed', { msg: getErrorMessage(error) }));
    } finally {
      setBackendModelsLoading(false);
    }
  };

  const handleBackendTest = async () => {
    if (!selectedBackend?.apiUrl?.trim()) {
      setNotice({ kind: 'warning', text: t('set.fillApiUrlFirst') });
      return;
    }
    setNotice(null);
    setBackendTestState('testing');
    setBackendTestMessage('');
    const targetId = selectedBackend.id;
    const apiUrlTrimmed = selectedBackend.apiUrl.trim();
    const apiKeyTrimmed = selectedBackend.clearApiKey ? '' : selectedBackend.apiKey?.trim() || '';
    try {
      let fetchedIds: string[] = [];
      let listError: unknown = null;
      try {
        const res = await testBackendLlmConfig({
          apiUrl: apiUrlTrimmed,
          apiKey: apiKeyTrimmed,
          clearApiKey: selectedBackend.clearApiKey,
          provider: selectedBackend.provider,
          profileId: targetId,
          compat: normalizeCompat(selectedBackend.compat),
        });
        fetchedIds = filterChatModels(
          (res.data?.data || [])
            .map((m) => m.id)
            .filter((id): id is string => typeof id === 'string' && Boolean(id))
        );
        if (fetchedIds.length > 0) {
          setBackendProfiles((prev) =>
            prev.map((p) =>
              p.id === targetId
                ? { ...p, models: [...new Set([...fetchedIds, ...(p.enabledModels || [])])] }
                : p
            )
          );
        }
      } catch (error: unknown) {
        if (getResponseErrorCode(error) === 'UPSTREAM_AUTH_FAILED' || getErrorStatus(error) === 401) {
          throw error;
        }
        listError = error;
      }

      const modelToProbe = pickProbeModel({
        selectedModel: selectedBackend.model,
        enabledModels: selectedBackend.enabledModels,
        fetchedIds,
      });
      if (modelToProbe) {
        const probe = await testBackendLlmConfig({
          apiUrl: apiUrlTrimmed,
          apiKey: apiKeyTrimmed,
          clearApiKey: selectedBackend.clearApiKey,
          model: modelToProbe,
          provider: selectedBackend.provider,
          profileId: targetId,
          compat: normalizeCompat(selectedBackend.compat),
        });
        const needAutoEnable = !(selectedBackend.enabledModels || []).length;
        if (needAutoEnable) {
          setBackendProfiles((prev) =>
            prev.map((p) =>
              p.id === targetId
                ? {
                    ...p,
                    models: [...new Set([...(p.models || []), modelToProbe])],
                    enabledModels: [modelToProbe],
                    model: modelToProbe,
                  }
                : p
            )
          );
        }
        setBackendTestState('ok');
        setBackendTestMessage(
          needAutoEnable
            ? t('set.modelUsableAutoEnabled', { model: modelToProbe, ms: probe.data?.elapsedMs ?? '?' })
            : t('set.modelUsable', { model: modelToProbe, ms: probe.data?.elapsedMs ?? '?' })
        );
      } else if (listError) {
        throw listError;
      } else {
        setBackendTestState('ok');
        setBackendTestMessage(
          fetchedIds.length > 0 ? t('set.connOkWithModels', { n: fetchedIds.length }) : t('set.connOkNoModel')
        );
      }
    } catch (error: unknown) {
      setBackendTestState('fail');
      setBackendTestMessage(t('set.connFailed', { msg: getResponseErrorDetail(error, '') }));
    }
  };

  const addVendorProfile = (vendor: VendorPreset) => {
    const isOllamaVendor = vendor.providerType === 'ollama';
    const isAnthropicVendor = vendor.providerType === 'anthropic';
    setNotice(null);
    if (isHostedMode) {
      const vUrl = normalizeVendorUrl(vendor.hostedApiUrl, isOllamaVendor);
      const existing = backendProfiles.find((p) => {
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
        const id = `hosted-${Date.now()}-${customSeq++}`;
        setBackendProfiles((prev) => [
          ...prev,
          {
            id,
            name: vendor.name,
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
      setBackendTestState('idle');
      setBackendTestMessage('');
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
          name: vendor.name,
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
    setTestState('idle');
    setTestMessage('');
  };

  const handleSave = async () => {
    setNotice(null);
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
        saveConfig({ provider: 'demo', currentModel: 'demo-assistant', ...sharedParams });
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
          : { provider: 'demo', currentModel: 'demo-assistant', ...sharedParams }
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
    }
    toast.success(t('settingsSaved'));
    setBaseline(formSnapshot);
    onClose();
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
  const labelCls = `block text-xs font-medium ${classes.mutedText}`;
  const helpTextCls = `text-xs leading-relaxed ${classes.mutedText}`;
  const successTextCls = classes.accentText;
  const errorTextCls = isDark ? 'text-red-400' : 'text-red-600';

  const selectedPreset = selected ? PROVIDER_PRESETS.find((p) => p.id === selected.id) : null;
  const isSelectedLocalOllama = selected
    ? selected.provider
      ? selected.provider === 'ollama'
      : selected.id === 'ollama' || selected.id === 'vendor-ollama'
    : false;
  const providerChips = (isHostedMode ? backendProfiles : profiles).map((profile) => {
    const preset = !isHostedMode ? PROVIDER_PRESETS.find((p) => p.id === profile.id) : null;
    return {
      id: profile.id,
      name: preset?.i18nKey ? t(preset.i18nKey) : profile.name || t('set.customProviderDefaultName'),
      hasKey: Boolean(profile.apiKey || profile.hasApiKey),
      enabledCount: profile.enabledModels?.length || (isHostedMode && profile.model ? 1 : 0),
    };
  });

  const handleSelectChip = (id: string) => {
    setActivePane('provider');
    setNotice(null);
    if (isHostedMode) {
      setBackendActiveId(id);
      setBackendTestState('idle');
      setBackendTestMessage('');
    } else {
      setSelectedId(id);
    }
  };

  const noticeClass =
    notice?.kind === 'error'
      ? isDark
        ? 'border-[#5a3b34] bg-[#2a1f1c] text-[#f3dcd6]'
        : 'border-[#e4cbc4] bg-[#f8efec] text-[#7a291e]'
      : isDark
        ? 'border-[#4f422b] bg-[#2a251c] text-[#e2b969]'
        : 'border-[#e7dac0] bg-[#fbf7ee] text-[#8a5b14]';

  return (
    <>
      <Dialog
        open={isOpen}
        onClose={handleRequestClose}
        lightDismiss={false}
        closeOnEsc={!dirty}
        splitBody
        widthClass="max-w-[780px]"
        title={t('settings')}
        footer={
          <div className="flex items-center justify-between gap-3">
            <span
              className={`inline-flex items-center gap-2 text-xs ${
                dirty ? classes.accentText : classes.mutedText
              }`}
            >
              {dirty ? (
                <span className="h-2 w-2 rounded-full bg-current" />
              ) : (
                <CheckCircle2 size={13} strokeWidth={1.6} />
              )}
              {dirty ? t('set.unsaved') : t('set.saved')}
            </span>
            <span className="flex items-center gap-2">
              <Button onClick={handleRequestClose}>{t('cancel')}</Button>
              <Button variant="primary" onClick={() => void handleSave()} disabled={!dirty}>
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
              <div
                role="alert"
                className={`mb-3 rounded-[10px] border px-3 py-2 text-xs leading-5 ${noticeClass}`}
              >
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
                disabled={!isHostedMode && nothingConfigured}
              />
            ) : pane === 'add' ? (
              <div>
                {!isHostedMode && !profiles.length && (
                  <p className={`mb-3 ${helpTextCls}`}>{t('demoHint')}</p>
                )}
                <div className="grid grid-cols-2 gap-x-3 sm:gap-x-5">
                  {VENDOR_PRESETS.map((vendor) => (
                    <button
                      key={vendor.id}
                      type="button"
                      onClick={() => addVendorProfile(vendor)}
                      className={`flex min-h-11 sm:min-h-12 items-center justify-between gap-1 border-b px-1 sm:px-2 text-left text-sm ${classes.hairline} ${classes.buttonHover} ${classes.focusRing}`}
                    >
                      {vendor.name}
                      <ChevronRight aria-hidden="true" size={15} strokeWidth={1.6} className={`shrink-0 ${classes.tertiaryText}`} />
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={isHostedMode ? addBackendProfile : addCustomProfile}
                  className={`mt-2 flex min-h-11 w-full items-center justify-between rounded-lg px-1 sm:px-2 text-sm ${classes.buttonHover} ${classes.focusRing}`}
                >
                  {t('set.customProviderDefaultName')}
                  <ChevronRight aria-hidden="true" size={15} strokeWidth={1.6} className={classes.tertiaryText} />
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {provider === 'custom' && selected && (
                  <div className="space-y-3.5">
                    {!selectedPreset && (
                      <div className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
                        <Input
                          aria-label={t('set.providerNamePlaceholder')}
                          value={selected.name}
                          onChange={(e) => updateSelected({ name: e.target.value })}
                          placeholder={t('set.providerNamePlaceholder')}
                        />
                        <Popconfirm
                          title={t('set.deleteProviderConfirm', { name: selected.name })}
                          onConfirm={removeSelected}
                          okText={t('delete')}
                          cancelText={t('cancel')}
                        >
                          <button
                            type="button"
                            className={`sm:order-last inline-flex min-h-10 sm:min-h-9 items-center justify-center gap-1 rounded-[8px] px-1 text-xs ${classes.focusRing} ${errorTextCls}`}
                          >
                            <Trash2 size={13} strokeWidth={1.6} /> {t('delete')}
                          </button>
                        </Popconfirm>
                        <Select
                          aria-label={t('set.apiFormatLabel')}
                          value={
                            selected.apiFormat === 'anthropic' || selected.provider === 'anthropic'
                              ? 'anthropic'
                              : isSelectedLocalOllama
                                ? 'ollama'
                                : 'openai'
                          }
                          onChange={(val) => {
                            if (val === 'anthropic') {
                              updateSelected({ apiFormat: 'anthropic', provider: 'anthropic' });
                            } else if (val === 'ollama') {
                              updateSelected({ apiFormat: '', provider: 'ollama' });
                            } else {
                              updateSelected({ apiFormat: '', provider: 'custom' });
                            }
                          }}
                          wrapperClassName="max-sm:col-span-2 w-full"
                          options={[
                            { value: 'openai', label: t('set.openaiCompatible') },
                            { value: 'anthropic', label: t('set.anthropicNative') },
                            { value: 'ollama', label: t('set.ollamaProvider') },
                          ]}
                        />
                      </div>
                    )}

                    <ProviderFields
                      profile={selected}
                      onPatch={updateSelected}
                      onResetTest={(clearMsg) => {
                        setTestState('idle');
                        if (clearMsg) setTestMessage('');
                      }}
                      apiUrlPlaceholder={
                        selectedPreset?.placeholder ||
                        (isSelectedLocalOllama
                          ? 'http://localhost:11434/v1'
                          : selected.apiFormat === 'anthropic' || selected.provider === 'anthropic'
                            ? 'https://api.anthropic.com/v1'
                            : 'https://api.openai.com/v1')
                      }
                      keyWarning={
                        !import.meta.env.DEV &&
                        !USE_LOCAL_DATA && (
                          <p
                            className={`text-[11px] leading-relaxed ${
                              isDark ? 'text-amber-300/90' : 'text-amber-700'
                            }`}
                          >
                            {t('set.directProdWarning')}
                          </p>
                        )
                      }
                      modelsLoading={modelsAutoLoading}
                      onOpenModels={() => void loadModelsOnDemand()}
                    />

                    <TestConnection
                      onTest={() => void handleTest()}
                      state={testState}
                      message={testMessage}
                      disabled={!selected.apiUrl?.trim()}
                      successCls={successTextCls}
                      errorCls={errorTextCls}
                    />

                    {!isSelectedLocalOllama && (
                      <CompatSection
                        profile={selected}
                        profileKey={`custom:${selected.id}`}
                        isOpen={isOpen}
                        resetSignal={false}
                        onPatch={updateSelected}
                      />
                    )}
                  </div>
                )}

                {provider === 'backend' && (
                  <div className="space-y-4">
                    {backendLoadError && (
                      <div role="alert" className={`text-sm ${errorTextCls}`}>
                        {backendLoadError}
                      </div>
                    )}

                    {selectedBackend && (
                      <div className="space-y-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex-1 max-w-xs">
                            <Input
                              aria-label={t('set.providerNamePlaceholder')}
                              value={selectedBackend.name}
                              onChange={(e) => updateSelectedBackend({ name: e.target.value })}
                              placeholder={t('set.providerNamePlaceholder')}
                              disabled={backendLoading}
                            />
                          </div>
                          {backendProfiles.length > 1 && (
                            <Popconfirm
                              title={t('set.deleteProviderConfirm', { name: selectedBackend.name })}
                              onConfirm={removeSelectedBackend}
                              okText={t('delete')}
                              cancelText={t('cancel')}
                            >
                              <button
                                type="button"
                                className={`inline-flex min-h-9 items-center gap-1 rounded-[8px] px-1 text-xs shrink-0 ${classes.focusRing} ${errorTextCls}`}
                              >
                                <Trash2 size={13} strokeWidth={1.6} /> {t('delete')}
                              </button>
                            </Popconfirm>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <label className={labelCls}>{t('set.apiFormatLabel')}</label>
                          <SegmentedRadio
                            ariaLabel={t('set.apiFormatLabel')}
                            value={selectedBackend.provider || 'custom'}
                            onChange={(val) => {
                              updateSelectedBackend({ provider: toProfileProvider(val) });
                              setBackendTestState('idle');
                            }}
                            disabled={backendLoading}
                            options={[
                              { value: 'custom', label: t('set.openaiCompatible') },
                              { value: 'anthropic', label: t('set.anthropicNative') },
                              { value: 'ollama', label: t('set.ollamaProvider') },
                            ]}
                          />
                        </div>

                        <ProviderFields
                          profile={selectedBackend}
                          onPatch={updateSelectedBackend}
                          onResetTest={(clearMsg) => {
                            setBackendTestState('idle');
                            if (clearMsg) setBackendTestMessage('');
                          }}
                          apiUrlPlaceholder={
                            selectedBackend.provider === 'anthropic'
                              ? 'https://api.anthropic.com/v1'
                              : selectedBackend.provider === 'ollama'
                                ? 'http://localhost:11434'
                                : 'https://api.openai.com/v1'
                          }
                          keySavedLabel={t('set.keySavedOnServer')}
                          modelsLoading={backendModelsLoading}
                          onOpenModels={() => void loadBackendModelsOnDemand()}
                          disabled={backendLoading}
                        />

                        <TestConnection
                          onTest={() => void handleBackendTest()}
                          state={backendTestState}
                          message={backendTestMessage}
                          disabled={!selectedBackend.apiUrl?.trim() || backendLoading}
                          successCls={successTextCls}
                          errorCls={errorTextCls}
                        />

                        {selectedBackend.provider !== 'ollama' && (
                          <CompatSection
                            profile={selectedBackend}
                            profileKey={`backend:${selectedBackend.id}`}
                            isOpen={isOpen}
                            resetSignal={backendLoading}
                            onPatch={updateSelectedBackend}
                            disabled={backendLoading}
                          />
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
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
