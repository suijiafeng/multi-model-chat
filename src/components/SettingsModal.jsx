import { useState, useEffect, useRef } from 'react';
import { Modal, Input, Radio, Button, Select, message, Popconfirm } from 'antd';
import { CheckCircle2, Trash2 } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import {
  getConfig,
  saveConfig,
  saveProfiles,
  ensureKeyCacheReady,
  resolveProviderName,
  isServerAccountSession,
} from '../store/llmConfig';
import {
  getBackendLlmProfiles,
  saveBackendLlmProfiles,
  testBackendLlmConfig,
} from '../apis/llm';
import { USE_LOCAL_DATA } from '../constants';
import { PROVIDER_PRESETS, VENDOR_PRESETS } from '../constants/providerPresets';
import { WebCryptoUnavailableError } from '../utils/keyVault';
import { normalizeCompat } from '../../shared/llmProtocol';
import { filterChatModels, pickProbeModel } from '../utils/modelList';
import { fetchOpenAiModelIds, probeModelCompletion } from './settings/directClient';
import CompatSection from './settings/CompatSection';
import GenerationParamsPane from './settings/GenerationParamsPane';
import { ProviderFields, TestConnection } from './settings/ProviderFields';
import SettingsNav from './settings/SettingsNav';

// 表单的可比较快照：与"打开弹窗时的基线"逐字节比对，判断有没有未保存的修改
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
}) =>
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
const newCustomId = () => `custom-${Date.now()}-${customSeq++}`;
const DEMO_CHIP_ID = '__demo__';

const isSameOrigin = (urlA, urlB) => {
  try {
    return new URL(String(urlA || '')).origin === new URL(String(urlB || '')).origin;
  } catch {
    return false;
  }
};

const normalizeVendorUrl = (url, stripV1 = false) => {
  const clean = String(url || '').trim().replace(/\/+$/, '').toLowerCase();
  return stripV1 ? clean.replace(/\/v1$/, '') : clean;
};

const SettingsModal = ({ isOpen, onClose }) => {
  const { isDark, classes } = useTheme();
  const { t } = useLanguage();
  const isHostedMode = isServerAccountSession();

  const [profiles, setProfiles] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [activePane, setActivePane] = useState('provider');
  const [contextTokens, setContextTokens] = useState(8000);
  const [autoCompress, setAutoCompress] = useState(false);
  const [compressThreshold, setCompressThreshold] = useState(0.8);
  const [think, setThink] = useState(false);
  const [temperature, setTemperature] = useState(null);
  const [topP, setTopP] = useState(null);
  const [maxTokens, setMaxTokens] = useState(null);
  const [reasoningEffort, setReasoningEffort] = useState('medium');
  const [testState, setTestState] = useState('idle');
  const [testMessage, setTestMessage] = useState('');
  const [modelsAutoLoading, setModelsAutoLoading] = useState(false);
  const lastFetchSigRef = useRef(new Map());
  const [baseline, setBaseline] = useState(null);

  const verifyAbortRef = useRef(null);

  const [backendProfiles, setBackendProfiles] = useState([]);
  const [backendActiveId, setBackendActiveId] = useState('');
  const [backendLoading, setBackendLoading] = useState(false);
  const [backendLoadError, setBackendLoadError] = useState('');
  const [backendTestState, setBackendTestState] = useState('idle');
  const [backendTestMessage, setBackendTestMessage] = useState('');
  const [backendModelsLoading, setBackendModelsLoading] = useState(false);
  const lastBackendFetchSigRef = useRef(new Map());

  const selected = profiles.find((p) => p.id === selectedId) || null;
  const selectedBackend =
    backendProfiles.find((p) => p.id === backendActiveId) || backendProfiles[0] || null;

  const provider = isHostedMode ? 'backend' : 'custom';
  const nothingConfigured =
    provider === 'backend'
      ? !backendProfiles.some((p) => p.apiUrl?.trim())
      : !profiles.some((p) => p.apiUrl?.trim());

  const effectiveKey = (profile) => {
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
    const nextProfiles = config.profiles.map((p) => ({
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
    let nextSelectedId = hosted ? '' : config.activeProfileId || config.profiles[0]?.id || '';
    if (!hosted && !nextSelectedId && resolveProviderName() === 'demo') {
      nextSelectedId = DEMO_CHIP_ID;
    }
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
          const loaded = (res.data?.profiles || []).map((p) => ({
            id: p.id,
            name: p.name || 'Custom',
            provider: p.provider || 'custom',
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
          const initialProfiles =
            loaded.length > 0
              ? loaded
              : [
                  {
                    id: 'hosted-default',
                    name: t('set.openaiCompatible'),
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
                ];
          const activeId = res.data?.activeProfileId || initialProfiles[0]?.id || '';
          setBackendProfiles(initialProfiles);
          setBackendActiveId(activeId);
          setBaseline((prev) => {
            if (prev === null) return prev;
            const obj = JSON.parse(prev);
            return JSON.stringify({
              ...obj,
              backend: {
                backendActiveId: activeId,
                backendProfiles: initialProfiles.map((p) => ({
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
        .catch((error) => {
          setBackendLoadError(
            error.response?.status === 401
              ? t('set.loginFirstForBackend')
              : t('set.backendLoadFailed', { msg: error.response?.data?.message || error.message })
          );
        })
        .finally(() => setBackendLoading(false));
    }
    // 只在打开时取一次配置；backend* 初值只用于组基线，不需要作为依赖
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

  const updateSelected = (patch) => {
    setProfiles((prev) => prev.map((p) => (p.id === selectedId ? { ...p, ...patch } : p)));
  };

  const applyPreset = (preset) => {
    const existing = profiles.find((p) => p.id === preset.id);
    if (existing) {
      setSelectedId(existing.id);
    } else {
      setProfiles((prev) => [
        ...prev,
        {
          id: preset.id,
          name: preset.name,
          provider: preset.providerType || 'custom',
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
  };

  const addCustomProfile = () => {
    const customCount = profiles.filter(
      (p) => !PROVIDER_PRESETS.some((preset) => preset.id === p.id)
    ).length;
    if (customCount >= 10) {
      message.warning(t('set.maxCustomProviders'));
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
  };

  const removeSelected = () => {
    setProfiles((prev) => {
      const next = prev.filter((p) => p.id !== selectedId);
      setSelectedId(next[0]?.id || '');
      return next;
    });
    setTestState('idle');
    setTestMessage('');
  };

  const applyFetchedModels = (ids) => {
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
    let fetchedIds = [];
    let modelsError = null;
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
    } catch (error) {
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
        setTestMessage(t('set.connFailedBrowser', { msg: modelsError.message }));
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
    } catch (error) {
      if (controller.signal.aborted) return;
      setTestState('fail');
      setTestMessage(
        modelsError
          ? t('set.connFailedBrowser', { msg: error.message })
          : t('set.modelCallFailed', { model: modelToProbe, msg: error.message })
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

  const updateSelectedBackend = (patch) => {
    setBackendProfiles((prev) =>
      prev.map((p) => (p.id === (selectedBackend?.id || backendActiveId) ? { ...p, ...patch } : p))
    );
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
    setBackendTestState('idle');
    setBackendTestMessage('');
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
      const ids = filterChatModels((res.data?.data || []).map((m) => m.id).filter(Boolean));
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
    } catch (error) {
      setBackendTestState('fail');
      setBackendTestMessage(t('set.connFailed', { msg: error.message }));
    } finally {
      setBackendModelsLoading(false);
    }
  };

  const handleBackendTest = async () => {
    if (!selectedBackend?.apiUrl?.trim()) {
      message.warning(t('set.fillApiUrlFirst'));
      return;
    }
    setBackendTestState('testing');
    setBackendTestMessage('');
    const targetId = selectedBackend.id;
    const apiUrlTrimmed = selectedBackend.apiUrl.trim();
    const apiKeyTrimmed = selectedBackend.clearApiKey ? '' : selectedBackend.apiKey?.trim() || '';
    try {
      let fetchedIds = [];
      let listError = null;
      try {
        const res = await testBackendLlmConfig({
          apiUrl: apiUrlTrimmed,
          apiKey: apiKeyTrimmed,
          clearApiKey: selectedBackend.clearApiKey,
          provider: selectedBackend.provider,
          profileId: targetId,
          compat: normalizeCompat(selectedBackend.compat),
        });
        fetchedIds = filterChatModels((res.data?.data || []).map((m) => m.id).filter(Boolean));
        if (fetchedIds.length > 0) {
          setBackendProfiles((prev) =>
            prev.map((p) =>
              p.id === targetId
                ? { ...p, models: [...new Set([...fetchedIds, ...(p.enabledModels || [])])] }
                : p
            )
          );
        }
      } catch (error) {
        // 部分平台不开放 /models，仍继续尝试探测已填模型
        if (error.response?.data?.code === 'UPSTREAM_AUTH_FAILED' || error.response?.status === 401) {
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
    } catch (error) {
      setBackendTestState('fail');
      setBackendTestMessage(t('set.connFailed', { msg: error.response?.data?.message || error.message }));
    }
  };

  const addVendorProfile = (vendor) => {
    if (!vendor) return;
    const isOllamaVendor = vendor.providerType === 'ollama';
    const isAnthropicVendor = vendor.providerType === 'anthropic';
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
            provider: vendor.providerType || 'custom',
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
        message.warning(t('set.maxCustomProviders'));
        return;
      }
      setProfiles((prev) => [
        ...prev,
        {
          id: vendor.id,
          name: vendor.name,
          provider: vendor.providerType || 'custom',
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
        message.success(t('settingsSaved'));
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
            message.warning(t('set.apiUrlOriginChangedKeyRequired', { name: p.name }));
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
        message.warning(t('set.selectModelBeforeSave'));
        return;
      }
      try {
        await saveProfiles(normalized, active?.id || '');
      } catch (error) {
        message.error(
          t(error instanceof WebCryptoUnavailableError ? 'secureChatRequired' : 'set.saveLocallyFailed')
        );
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
        message.warning(t('set.fillApiUrl'));
        return;
      }
      const activeHosted =
        validHosted.find((p) => p.id === backendActiveId && p.enabledModels.length) ||
        validHosted.find((p) => p.enabledModels.length) ||
        null;
      if (!activeHosted) {
        message.warning(t('set.fillModelName'));
        return;
      }
      let savedRes;
      try {
        savedRes = await saveBackendLlmProfiles({
          profiles: validHosted,
          activeProfileId: activeHosted.id,
        });
      } catch (error) {
        message.error(
          t('set.saveToServerFailed', { msg: error.response?.data?.message || error.message })
        );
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
    message.success(t('settingsSaved'));
    setBaseline(formSnapshot);
    onClose();
  };

  const handleRequestClose = () => {
    if (!dirty) {
      onClose();
      return;
    }
    Modal.confirm({
      title: t('set.discardTitle'),
      content: t('set.discardContent'),
      okText: t('set.discardOk'),
      cancelText: t('set.keepEditing'),
      okButtonProps: { danger: true },
      keyboard: false,
      maskClosable: false,
      onOk: onClose,
    });
  };

  const modalThemeClass = isDark
    ? 'settings-modal settings-modal-dark settings-modal-split'
    : 'settings-modal settings-modal-light settings-modal-split';
  const dropdownPopupClass = isDark
    ? 'settings-modal-dropdown settings-modal-dropdown-dark'
    : 'settings-modal-dropdown';
  const labelCls = `block text-xs font-medium ${classes.mutedText}`;
  const helpTextCls = `text-xs leading-relaxed ${classes.mutedText}`;
  const inputCls = `text-sm tabular-nums ${classes.themeTransition} ${classes.input}`;
  const successTextCls = isDark ? 'text-emerald-400' : 'text-emerald-700';
  const errorTextCls = isDark ? 'text-red-400' : 'text-red-600';

  const selectedPreset = selected ? PROVIDER_PRESETS.find((p) => p.id === selected.id) : null;
  const isSelectedLocalOllama = selected
    ? selected.provider
      ? selected.provider === 'ollama'
      : selected.id === 'ollama' || selected.id === 'vendor-ollama'
    : false;
  const chipItems = [
    ...PROVIDER_PRESETS.map((preset) => ({ id: preset.id, preset })),
    ...profiles
      .filter((p) => !PROVIDER_PRESETS.some((preset) => preset.id === p.id))
      .map((p) => ({ id: p.id, preset: null })),
  ].map(({ id, preset }) => {
    const configured = profiles.find((p) => p.id === id);
    return {
      id,
      isPreset: !!preset,
      name: preset ? (preset.i18nKey ? t(preset.i18nKey) : preset.name) : configured.name,
      preset,
      configured,
      hasKey: !!(configured && (configured.apiKey || configured.hasApiKey)),
      enabledCount: configured?.enabledModels?.length || 0,
    };
  });

  const providerChips = isHostedMode
    ? backendProfiles.map((bp) => ({
        id: bp.id,
        isHosted: true,
        name: bp.name || t('set.customProviderDefaultName'),
        hasKey: Boolean(bp.hasApiKey || bp.apiKey),
        enabledCount: bp.enabledModels?.length || (bp.model ? 1 : 0),
      }))
    : [
        ...(resolveProviderName() === 'demo' || selectedId === DEMO_CHIP_ID
          ? [
              {
                id: DEMO_CHIP_ID,
                isDemo: true,
                name: t('set.demoProvider'),
                hasKey: false,
                enabledCount: 0,
              },
            ]
          : []),
        ...chipItems,
      ];

  const handleSelectChip = (item) => {
    setActivePane('provider');
    if (item.isHosted) {
      setBackendActiveId(item.id);
      setBackendTestState('idle');
      setBackendTestMessage('');
      return;
    }
    if (item.isDemo) {
      setSelectedId(DEMO_CHIP_ID);
      setTestState('idle');
      setTestMessage('');
      return;
    }
    if (item.isPreset) applyPreset(item.preset);
    else setSelectedId(item.id);
  };

  return (
    <Modal
      title={
        <span className={`text-base font-semibold tracking-normal ${classes.text}`}>
          {t('settings')}
        </span>
      }
      open={isOpen}
      onCancel={handleRequestClose}
      maskClosable={false}
      keyboard={!dirty}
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
            <Button
              type="primary"
              onClick={handleSave}
              disabled={!dirty}
              className="shadow-none"
            >
              {t('save')}
            </Button>
          </span>
        </div>
      }
      className={modalThemeClass}
      wrapClassName={isDark ? 'settings-modal-wrap settings-modal-wrap-dark' : 'settings-modal-wrap'}
      centered
      width={780}
      styles={{
        body: {
          backgroundColor: isDark ? '#252320' : '#fdfcf8',
          color: isDark ? '#f3efe7' : '#1f1d1a',
          padding: 0,
          overflow: 'hidden',
        },
        header: {
          backgroundColor: isDark ? '#252320' : '#fdfcf8',
          borderBottom: isDark
            ? '1px solid rgba(243,239,231,0.08)'
            : '1px solid rgba(31,29,26,0.08)',
          paddingBottom: '14px',
        },
        mask: {
          backgroundColor: isDark ? 'rgba(0, 0, 0, 0.62)' : 'rgba(31, 29, 26, 0.30)',
        },
      }}
    >
      <div className="flex flex-col sm:flex-row max-h-[75dvh] sm:max-h-[68vh]">
        <SettingsNav
          providerChips={providerChips}
          activePane={activePane}
          selectedId={selectedId}
          selectedBackendId={selectedBackend?.id || ''}
          isHostedMode={isHostedMode}
          backendLoading={backendLoading}
          onSelectChip={handleSelectChip}
          onAddProvider={() => {
            setActivePane('provider');
            if (isHostedMode) addBackendProfile();
            else addCustomProfile();
          }}
          onSelectGeneration={() => setActivePane('generation')}
        />

        <div className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-5">
          {activePane === 'generation' ? (
            <div className="space-y-4">
              <h3 className="text-sm font-semibold">{t('set.generalParams')}</h3>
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
                dropdownPopupClass={dropdownPopupClass}
              />
            </div>
          ) : (
            <div className="space-y-4">
              {/* 多厂商一键预设：直接添加 OpenAI / Anthropic / Gemini / DeepSeek / 通义 / 智谱 / Kimi / OpenRouter / SiliconFlow / Groq / xAI / Ollama */}
              <div className={`flex flex-wrap items-center justify-between gap-2 pb-3 border-b ${classes.hairline}`}>
                <span className={`text-xs font-medium ${classes.mutedText}`}>
                  {t('set.quickAddVendor')}
                </span>
                <Select
                  size="small"
                  value={null}
                  placeholder={t('set.pickVendorPlaceholder')}
                  className="w-full sm:w-[220px]"
                  classNames={{ popup: { root: dropdownPopupClass } }}
                  disabled={isHostedMode && backendLoading}
                  onChange={(vendorId) => {
                    const vendor = VENDOR_PRESETS.find((v) => v.id === vendorId);
                    addVendorProfile(vendor);
                  }}
                  options={VENDOR_PRESETS.map((v) => ({ value: v.id, label: v.name }))}
                />
              </div>
              {!isHostedMode && nothingConfigured && (selectedId === DEMO_CHIP_ID || !selected) && (
                <div className="py-4 space-y-2">
                  <div className="text-sm font-semibold">{t('set.demoProvider')}</div>
                  <p className={helpTextCls}>{t('demoHint')}</p>
                </div>
              )}

              {provider === 'custom' && selected && (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold truncate">
                      {selectedPreset?.i18nKey ? t(selectedPreset.i18nKey) : selected.name}
                    </span>
                    {!selectedPreset && (
                      <Popconfirm
                        title={t('set.deleteProviderConfirm', { name: selected.name })}
                        onConfirm={removeSelected}
                        okText={t('delete')}
                        cancelText={t('cancel')}
                      >
                        <button
                          type="button"
                          className={`inline-flex items-center gap-1 text-xs shrink-0 ${
                            isDark ? 'text-red-400 hover:text-red-300' : 'text-red-600 hover:text-red-700'
                          }`}
                        >
                          <Trash2 size={13} strokeWidth={1.6} /> {t('delete')}
                        </button>
                      </Popconfirm>
                    )}
                  </div>
                  {!selectedPreset && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Input
                        value={selected.name}
                        onChange={(e) => updateSelected({ name: e.target.value })}
                        placeholder={t('set.providerNamePlaceholder')}
                        className={inputCls}
                      />
                      <Select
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
                        className={`w-full ${inputCls}`}
                        classNames={{ popup: { root: dropdownPopupClass } }}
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
                    keySavedFallbackKey="set.keySavedPlaceholder"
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
                    modelsPlaceholder={t('set.selectModels')}
                    modelsLoading={modelsAutoLoading}
                    onOpenModels={loadModelsOnDemand}
                    modelsHint={
                      selected.apiUrl?.trim() &&
                      (selected.apiKey?.trim() || selected.hasApiKey) &&
                      !selected.enabledModels?.length
                        ? t('set.pickModelHint')
                        : ''
                    }
                    dropdownPopupClass={dropdownPopupClass}
                  />

                  {!isSelectedLocalOllama && (
                    <CompatSection
                      profile={selected}
                      profileKey={`custom:${selected.id}`}
                      isOpen={isOpen}
                      resetSignal={false}
                      onPatch={updateSelected}
                      dropdownPopupClass={dropdownPopupClass}
                    />
                  )}

                  <div
                    className={`flex flex-row-reverse justify-start items-center gap-3 flex-wrap pt-3 border-t ${classes.hairline}`}
                  >
                    <TestConnection
                      onTest={handleTest}
                      state={testState}
                      message={testMessage}
                      disabled={!selected.apiUrl?.trim()}
                      successCls={successTextCls}
                      errorCls={errorTextCls}
                    />
                  </div>
                </div>
              )}

              {provider === 'backend' && (
                <div className="space-y-4">
                  {backendLoadError && <div className={`text-sm ${errorTextCls}`}>{backendLoadError}</div>}

                  {selectedBackend && (
                    <div className="space-y-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <Input
                          value={selectedBackend.name}
                          onChange={(e) => updateSelectedBackend({ name: e.target.value })}
                          placeholder={t('set.providerNamePlaceholder')}
                          disabled={backendLoading}
                          className={`max-w-xs ${inputCls}`}
                        />
                        {backendProfiles.length > 1 && (
                          <Popconfirm
                            title={t('set.deleteProviderConfirm', { name: selectedBackend.name })}
                            onConfirm={removeSelectedBackend}
                            okText={t('delete')}
                            cancelText={t('cancel')}
                          >
                            <button
                              type="button"
                              className={`inline-flex items-center gap-1 text-xs shrink-0 ${errorTextCls}`}
                            >
                              <Trash2 size={13} strokeWidth={1.6} /> {t('delete')}
                            </button>
                          </Popconfirm>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <label className={labelCls}>{t('set.apiFormatLabel')}</label>
                        <Radio.Group
                          value={selectedBackend.provider}
                          onChange={(e) => {
                            updateSelectedBackend({ provider: e.target.value });
                            setBackendTestState('idle');
                          }}
                          disabled={backendLoading}
                          className="grid grid-cols-3 gap-2 w-full"
                        >
                          {[
                            { value: 'custom', label: t('set.openaiCompatible') },
                            { value: 'anthropic', label: t('set.anthropicNative') },
                            { value: 'ollama', label: t('set.ollamaProvider') },
                          ].map((opt) => (
                            <Radio.Button
                              key={opt.value}
                              value={opt.value}
                              className="text-center px-1.5 py-1.5 h-auto rounded-[8px] text-xs sm:text-sm"
                            >
                              {opt.label}
                            </Radio.Button>
                          ))}
                        </Radio.Group>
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
                        keySavedFallbackKey="set.keySavedOnServer"
                        modelsPlaceholder={t('set.backendModelsSelect')}
                        modelsLoading={backendModelsLoading}
                        onOpenModels={loadBackendModelsOnDemand}
                        modelsHint={!selectedBackend.apiUrl?.trim() ? t('set.hostedEmptyHint') : ''}
                        disabled={backendLoading}
                        dropdownPopupClass={dropdownPopupClass}
                      />

                      {selectedBackend.provider !== 'ollama' && (
                        <CompatSection
                          profile={selectedBackend}
                          profileKey={`backend:${selectedBackend.id}`}
                          isOpen={isOpen}
                          resetSignal={backendLoading}
                          onPatch={updateSelectedBackend}
                          disabled={backendLoading}
                          dropdownPopupClass={dropdownPopupClass}
                        />
                      )}

                      <div
                        className={`flex flex-row-reverse justify-start items-center gap-3 flex-wrap pt-3 border-t ${classes.hairline}`}
                      >
                        <TestConnection
                          onTest={handleBackendTest}
                          state={backendTestState}
                          message={backendTestMessage}
                          disabled={!selectedBackend.apiUrl?.trim() || backendLoading}
                          successCls={successTextCls}
                          errorCls={errorTextCls}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};

export default SettingsModal;
