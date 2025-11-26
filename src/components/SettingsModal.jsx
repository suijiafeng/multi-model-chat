import { useState, useEffect, useRef } from 'react';
import { Modal, Input, Radio, Button, Select, InputNumber, Switch, message, Popconfirm, Checkbox } from 'antd';
import { Zap, CheckCircle2, XCircle, Loader2, Trash2, Plus, ExternalLink, X } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import { getConfig, saveConfig, saveProfiles, resolveProviderName } from '../store/llmConfig';
import {
  getBackendLlmConfig,
  getBackendLlmProfiles,
  saveBackendLlmProfiles,
  testBackendLlmConfig,
} from '../apis/llm';
import { USE_LOCAL_DATA } from '../constants';
import { PROVIDER_PRESETS } from '../constants/providerPresets';
import { WebCryptoUnavailableError } from '../utils/keyVault';
import i18n from '../locales/i18n';
import { isAnthropicApi, normalizeAnthropicUrls, ANTHROPIC_VERSION } from '../apis/providers/anthropic';
import {
  normalizeOpenAiUrls,
  filterChatModels,
  pickProbeModel,
  usesMaxCompletionTokens,
  buildProbeBody,
  isTokenLimitParamError,
} from '../utils/modelList';

// 从任意 OpenAI 兼容或 Anthropic 平台拉取模型 id 列表（浏览器直连，用于 custom 模式）。
const fetchOpenAiModelIds = async (baseUrl, apiKey, apiFormat = '') => {
  const isAnthropic = isAnthropicApi(baseUrl, apiFormat);
  const modelsUrl = isAnthropic
    ? normalizeAnthropicUrls(baseUrl).modelsUrl
    : normalizeOpenAiUrls(baseUrl).modelsUrl;
  const headers = isAnthropic
    ? {
        'anthropic-version': ANTHROPIC_VERSION,
        'anthropic-dangerous-direct-browser-access': 'true',
        ...(apiKey.trim() ? { 'x-api-key': apiKey.trim() } : {}),
      }
    : apiKey.trim()
    ? { Authorization: `Bearer ${apiKey.trim()}` }
    : {};
  let res;
  try {
    res = await fetch(modelsUrl, { headers, signal: AbortSignal.timeout(10000) });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error(i18n.t('set.networkOrCorsError'));
    }
    throw error;
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return filterChatModels((data?.data || []).map((m) => m.id).filter(Boolean));
};

// 模型可用性探测（浏览器直连，custom 模式）：向所选模型发一条最小对话请求。
// 接口连通 ≠ 模型可用——模型名拼错、无权限、欠费只有真正调用一次才会暴露。
// 非流式、限制 token 数为个位数/极小值，代价可忽略；返回耗时毫秒数。
const probeModelCompletion = async (baseUrl, apiKey, model, abortSignal, apiFormat = '') => {
  const isAnthropic = isAnthropicApi(baseUrl, apiFormat);
  const chatUrl = isAnthropic
    ? normalizeAnthropicUrls(baseUrl).messagesUrl
    : normalizeOpenAiUrls(baseUrl).chatUrl;
  const headers = isAnthropic
    ? {
        'Content-Type': 'application/json',
        'anthropic-version': ANTHROPIC_VERSION,
        'anthropic-dangerous-direct-browser-access': 'true',
        ...(apiKey.trim() ? { 'x-api-key': apiKey.trim() } : {}),
      }
    : {
        'Content-Type': 'application/json',
        ...(apiKey.trim() ? { Authorization: `Bearer ${apiKey.trim()}` } : {}),
      };
  const startedAt = Date.now();
  // 真跑一次推理比 /models 慢得多，超时放宽；外部 abortSignal（切换服务商等）可提前终止
  const timeout = AbortSignal.timeout(30000);
  const signal = abortSignal ? AbortSignal.any([timeout, abortSignal]) : timeout;

  const sendProbe = async (useCompletionTokens) => {
    const body = isAnthropic
      ? { model, max_tokens: 16, messages: [{ role: 'user', content: 'Hi' }] }
      : buildProbeBody(model, useCompletionTokens);
    let res;
    try {
      res = await fetch(chatUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      if (error instanceof TypeError && !abortSignal?.aborted) {
        throw new Error(i18n.t('set.networkOrCorsError'));
      }
      throw error;
    }
    if (res.ok) {
      await res.json();
      return { ok: true };
    }
    let detail = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      detail = data?.error?.message || data?.message || detail;
    } catch { /* 上游错误体不是 JSON 时保留状态码 */ }
    return { ok: false, status: res.status, detail };
  };

  const initialUseCompletion = !isAnthropic && usesMaxCompletionTokens(model);
  let result = await sendProbe(initialUseCompletion);
  if (!isAnthropic && !result.ok && isTokenLimitParamError(result.status, result.detail)) {
    result = await sendProbe(!initialUseCompletion);
  }
  if (!result.ok) {
    throw new Error(result.detail);
  }
  return Date.now() - startedAt;
};

// "测试连接"按钮 + 结果文案（custom / backend 两个分区共用同一套外观与状态图标）
const TestConnection = ({ onTest, state, message: msg, disabled, isDark, classes, successCls, errorCls }) => {
  const { t } = useLanguage();
  return (
  <>
    <Button
    size='small'
      onClick={onTest}
      disabled={disabled || state === 'testing'}
      icon={
        state === 'testing' ? <Loader2 size={14} className="animate-spin inline" />
        : state === 'ok' ? <CheckCircle2 size={16} strokeWidth={1.75} className="inline text-emerald-600" />
        : state === 'fail' ? <XCircle size={16} strokeWidth={1.75} className="inline text-red-600" />
        : <Zap size={16} strokeWidth={1.75} className="inline" />
      }
      className={`flex items-center gap-2 ${classes.themeTransition} ${
        isDark ? 'bg-[#121212] text-white border-white/10 hover:bg-white/5' : 'border-slate-200 text-slate-700'
      }`}
    >
      {state === 'testing' ? t('set.testing') : t('set.testConnection')}
    </Button>
    {msg && <p className={`text-sm ${state === 'ok' ? successCls : errorCls}`}>{msg}</p>}
  </>
  );
};

// 表单的可比较快照：与"打开弹窗时的基线"逐字节比对，判断有没有未保存的修改
const snapshotOf = ({
  provider,
  contextTokens,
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
    think,
    temperature,
    topP,
    maxTokens,
    reasoningEffort,
    selectedId,
    profiles: (profiles || []).map((p) => ({
      id: p.id,
      name: p.name,
      apiFormat: p.apiFormat || '',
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

// 「服务器托管」在服务商列表里的伪 id。原来它是「接口服务提供商」tab 的一个选项，
// 现在 tab 去掉了，它降级成服务商列表里的一张卡片——用户只需要回答"用哪家模型服务"
// 这一个问题，而不是先选模式、再选服务商。
const BACKEND_ID = '__backend__';
// 演示模式不是一张可配置的服务商卡，但打开设置时需要有明确的当前项
const DEMO_CHIP_ID = '__demo__';

const SettingsModal = ({ isOpen, onClose }) => {
  const { isDark, classes } = useTheme();
  const { t } = useLanguage();

  // 多服务商 profile 列表（apiKey 为明文，保存时由配置中心统一编码）
  const [profiles, setProfiles] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [contextTokens, setContextTokens] = useState(8000);
  const [think, setThink] = useState(false);
  const [temperature, setTemperature] = useState(null);
  const [topP, setTopP] = useState(null);
  const [maxTokens, setMaxTokens] = useState(null);
  const [reasoningEffort, setReasoningEffort] = useState('medium');
  // 连接测试状态：idle | testing | ok | fail
  const [testState, setTestState] = useState('idle');
  const [testMessage, setTestMessage] = useState('');
  const [modelsAutoLoading, setModelsAutoLoading] = useState(false);
  // 记录每个 profile 上一次自动拉取用的「地址|密钥」签名，避免同样的值重复请求
  const lastFetchSigRef = useRef(new Map());
  // 打开弹窗（或后端配置加载完）时的表单基线，用于判断"有没有未保存的修改"
  const [baseline, setBaseline] = useState(null);

  // "逐个验证"勾选项：勾上后点"测试连接"会对启用列表里的每个模型串行发对话探测，
  // 逐行展示 ✓/✗；取消勾选则维持只测默认模型的轻量行为。
  // batchResults: { [model]: { status: 'pending'|'testing'|'ok'|'fail', ms?, error? } }
  const [verifyEachEnabled, setVerifyEachEnabled] = useState(false);
  const [batchResults, setBatchResults] = useState({});
  // 验证期间切换服务商/关闭弹窗时终止在途探测请求（否则过期结果会写回新卡片的状态）
  const verifyAbortRef = useRef(null);

  // "服务器托管"模式专用状态：多服务商 Profile 存在后端账号下，不进 localStorage
  const [backendProfiles, setBackendProfiles] = useState([]);
  const [backendActiveId, setBackendActiveId] = useState('');
  const [backendLoading, setBackendLoading] = useState(false);
  const [backendLoadError, setBackendLoadError] = useState('');
  const [backendTestState, setBackendTestState] = useState('idle');
  const [backendTestMessage, setBackendTestMessage] = useState('');
  const [backendModelsLoading, setBackendModelsLoading] = useState(false);
  const lastBackendFetchSigRef = useRef(new Map());

  const selected = profiles.find((p) => p.id === selectedId) || null;
  const selectedBackend = backendProfiles.find((p) => p.id === backendActiveId) || backendProfiles[0] || null;

  // provider 不再是用户显式选的"模式"，而是从选中的服务商推导出来的结果：
  //   选中「服务器托管」→ backend；选中任意模型服务商 → custom；
  //   一个都没配（列表里没有选中项）→ 保存时回落 demo，见 handleSave。
  // 这样设置面板只问一个问题："用哪家模型服务"，而不是先选模式再选服务商。
  const provider = selectedId === BACKEND_ID ? 'backend' : 'custom';
  // 一个服务商都没配置过：当前实际跑的是演示模式，需要在面板上说清楚
  const nothingConfigured = provider === 'custom' && !profiles.some((p) => p.apiUrl?.trim());

  // 表单里的 key（新输入）为空时，取配置中心内存缓存里的已存明文——
  // 测试连接 / 自动拉模型需要真实 key，但它不进入表单、不渲染到 DOM
  const effectiveKey = (profile) => {
    if (profile.clearApiKey) return '';
    return (
      (profile.apiKey || '').trim() ||
      (profile.hasApiKey
        ? getConfig().profiles.find((p) => p.id === profile.id)?.apiKey || ''
        : '')
    );
  };

  // 打开弹窗时从配置中心加载当前值
  useEffect(() => {
    if (!isOpen) return;
    const config = getConfig();
    // 安全：表单不回填明文 key（避免暴露在 DOM/开发者工具里）。
    // apiKey 置空 + hasApiKey 标记"已保存"；留空保存 = 沿用旧值
    const nextProfiles = config.profiles.map((p) => ({
      ...p,
      apiKey: '',
      apiKeyMask: p.apiKeyMask || '',
      hasApiKey: Boolean(p.hasApiKey || p.apiKey),
      clearApiKey: false,
      models: [...p.models],
      enabledModels: [...(p.enabledModels || [])],
    }));
    // 上次用的是服务器托管，就直接选中那张卡；否则选中上次激活的服务商
    let nextSelectedId =
      config.provider === 'backend' && !USE_LOCAL_DATA
        ? BACKEND_ID
        : config.activeProfileId || config.profiles[0]?.id || '';
    // 演示回复没有对应的服务商卡，空选会让人以为还没进入任何模式
    if (!nextSelectedId && resolveProviderName() === 'demo') nextSelectedId = DEMO_CHIP_ID;
    const nextProvider = nextSelectedId === BACKEND_ID ? 'backend' : 'custom';
    setProfiles(nextProfiles);
    setSelectedId(nextSelectedId);
    setContextTokens(config.contextTokens);
    setThink(config.think);
    setTemperature(config.temperature ?? null);
    setTopP(config.topP ?? null);
    setMaxTokens(config.maxTokens ?? null);
    setReasoningEffort(config.reasoningEffort || 'medium');
    setTestState('idle');
    setTestMessage('');
    setBackendLoadError('');
    // 基线 = 刚加载进来的这份值，之后任何差异都算"未保存的修改"
    setBaseline(
      snapshotOf({
        provider: nextProvider,
        contextTokens: config.contextTokens,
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

    // 服务器托管模式的配置存在后端，需要单独拉取（依赖登录 session）
    if (!USE_LOCAL_DATA) {
      setBackendLoading(true);
      setBackendTestState('idle');
      setBackendTestMessage('');
      getBackendLlmProfiles()
        .catch(() => getBackendLlmConfig().then((r) => ({
          data: {
            activeProfileId: 'default',
            profiles: r.data?.apiUrl
              ? [{
                  id: 'default',
                  name: r.data.provider === 'ollama' ? 'Ollama' : r.data.provider === 'anthropic' ? 'Anthropic' : 'Default',
                  provider: r.data.provider || 'custom',
                  apiUrl: r.data.apiUrl,
                  hasApiKey: Boolean(r.data.hasApiKey),
                  apiKeyMask: '',
                  models: r.data.model ? [r.data.model] : [],
                  enabledModels: r.data.model ? [r.data.model] : [],
                  model: r.data.model || '',
                }]
              : [],
          },
        })))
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
          }));
          const activeId = res.data?.activeProfileId || loaded[0]?.id || '';
          setBackendProfiles(loaded);
          setBackendActiveId(activeId);
          setBaseline((prev) => {
            if (prev === null) return prev;
            const obj = JSON.parse(prev);
            return JSON.stringify({
              ...obj,
              backend: {
                backendActiveId: activeId,
                backendProfiles: loaded.map((p) => ({
                  id: p.id,
                  name: p.name,
                  provider: p.provider,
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

  // 更新当前选中 profile 的字段
  const updateSelected = (patch) => {
    setProfiles((prev) => prev.map((p) => (p.id === selectedId ? { ...p, ...patch } : p)));
  };

  // 点击预设：已配置过该平台则切换过去，否则新建一个 profile
  const applyPreset = (preset) => {
    const existing = profiles.find((p) => p.id === preset.id);
    if (existing) {
      setSelectedId(existing.id);
    } else {
      const profile = {
        id: preset.id,
        name: preset.name,
        apiFormat: preset.apiFormat || '',
        apiUrl: preset.apiUrl,
        apiKey: '',
        apiKeyMask: '',
        hasApiKey: false,
        clearApiKey: false,
        models: [...preset.fallbackModels],
        // 启用模型一律由用户手动勾选，不默认补选
        enabledModels: [],
        model: '',
      };
      setProfiles((prev) => [...prev, profile]);
      setSelectedId(preset.id);
    }
    setTestState('idle');
    setTestMessage('');
  };

  // 新建一个空白的自定义服务商（最多 10 个自定义服务商）
  const addCustomProfile = () => {
    const customCount = profiles.filter((p) => !PROVIDER_PRESETS.some((preset) => preset.id === p.id)).length;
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
        apiFormat: '',
        apiUrl: '',
        apiKey: '',
        apiKeyMask: '',
        hasApiKey: false,
        clearApiKey: false,
        models: [],
        enabledModels: [],
        model: '',
      },
    ]);
    setSelectedId(id);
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

  // 把拉取到的模型 id 列表写入选中 profile（作为勾选候选项，已过滤非对话模型）。
  // 用户手输的自定义模型名不在拉取结果里也保留；启用模型不做任何默认补选，
  // 完全由用户手动勾选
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

  // 手动"测试连接"，两步走：
  // ① 请求 {base}/models 验证地址/密钥并导入模型列表（接口连通性）；
  // ② 用选中的模型发一条最小对话请求（模型真实可用性）——模型名错误、
  //    无权限、欠费等问题只有这一步才能暴露。
  // /models 因 CORS 失败时②仍会执行：对话接口通了照样算测试通过。
  const handleTest = async () => {
    if (!selected) return;

    // 勾选了"逐个验证"：改为对每个启用模型串行探测（见 runVerifyEachModel）
    if (verifyEachEnabled) {
      await runVerifyEachModel();
      return;
    }
    setBatchResults({});
    setTestState('testing');
    setTestMessage('');

    // 单模型测试同样可被切换服务商终止
    verifyAbortRef.current?.abort();
    const controller = new AbortController();
    verifyAbortRef.current = controller;

    const apiKey = effectiveKey(selected);
    let fetchedIds = [];
    let modelsError = null;
    try {
      fetchedIds = await fetchOpenAiModelIds(selected.apiUrl, apiKey, selected.apiFormat);
      if (fetchedIds.length > 0) {
        applyFetchedModels(fetchedIds);
        lastFetchSigRef.current.set(selected.id, selected.apiUrl.trim() + '|' + apiKey);
      }
    } catch (error) {
      modelsError = error;
    }

    // 待验证的模型：已选默认模型 > 启用列表 > 预设匹配模型 > 过滤后的首个对话模型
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
        // 部分平台的 /models 接口有 CORS 限制，测试失败不代表对话一定不可用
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
        selected.apiFormat
      );
      if (controller.signal.aborted) return;
      const needAutoEnable = !(selected.enabledModels || []).length;
      if (needAutoEnable) {
        const targetId = selected.id;
        setProfiles((prev) =>
          prev.map((p) => {
            if (p.id !== targetId) return p;
            const currentEnabled = p.enabledModels || [];
            if (currentEnabled.length > 0) return p;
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
      if (controller.signal.aborted) return; // 被切换服务商终止：状态由切换方重置
      setTestState('fail');
      setTestMessage(
        modelsError
          ? t('set.connFailedBrowser', { msg: error.message })
          : t('set.modelCallFailed', { model: modelToProbe, msg: error.message })
      );
    }
  };

  // 逐个验证：串行探测每个启用模型的对话可用性。
  // 刻意不并发——免费平台按分钟限流，并发全测容易集体 429，串行 + 间隔更接近真实可用性；
  // 结果只是提示，不阻止保存（此刻限流失败不代表模型不可用）。
  const runVerifyEachModel = async () => {
    const modelsToVerify = selected.enabledModels?.length
      ? selected.enabledModels
      : selected.model
        ? [selected.model]
        : [];
    if (!modelsToVerify.length) {
      message.warning(t('set.fillModelName'));
      return;
    }

    // 每轮验证持有自己的 AbortController：切换服务商/关闭弹窗即 abort，
    // 在途请求立刻终止，循环也随之退出，不会把过期结果写进新状态
    verifyAbortRef.current?.abort();
    const controller = new AbortController();
    verifyAbortRef.current = controller;

    setTestState('testing');
    setTestMessage('');
    setBatchResults(Object.fromEntries(modelsToVerify.map((m) => [m, { status: 'pending' }])));
    const apiKey = effectiveKey(selected);
    let failCount = 0;

    for (let i = 0; i < modelsToVerify.length; i++) {
      if (controller.signal.aborted) return;
      const model = modelsToVerify[i];
      setBatchResults((prev) => ({ ...prev, [model]: { status: 'testing' } }));
      try {
        const ms = await probeModelCompletion(
          selected.apiUrl,
          apiKey,
          model,
          controller.signal,
          selected.apiFormat
        );
        setBatchResults((prev) => ({ ...prev, [model]: { status: 'ok', ms } }));
      } catch (error) {
        if (controller.signal.aborted) return; // 被终止：直接退出，状态由切换方重置
        failCount++;
        setBatchResults((prev) => ({ ...prev, [model]: { status: 'fail', error: error.message } }));
      }
      // 相邻探测之间留间隔，避免触发平台的每分钟限流
      if (i < modelsToVerify.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        if (controller.signal.aborted) return;
      }
    }

    if (failCount === 0) {
      setTestState('ok');
      setTestMessage(t('set.verifySummaryOk', { n: modelsToVerify.length }));
    } else {
      setTestState('fail');
      setTestMessage(t('set.verifySummaryFail', { fail: failCount, n: modelsToVerify.length }));
    }
  };

  // 切换服务商卡片时：终止在途的验证请求，并清掉上一家的验证结果与测试状态
  //（模型列表都换了，旧结果没有意义，残留的 testing 态还会卡住按钮）
  useEffect(() => {
    verifyAbortRef.current?.abort();
    setBatchResults({});
    setVerifyEachEnabled(false);
    setTestState('idle');
    setTestMessage('');
  }, [selectedId, isOpen]);

  // 从验证结果列表删除失败的模型：同步从上方"启用的模型"里移除，
  // 默认模型恰好是它时顺移到剩余第一个（与 Select 手动取消勾选的行为一致）
  const removeFailedModel = (model) => {
    setBatchResults((prev) => {
      const next = { ...prev };
      delete next[model];
      return next;
    });
    if (!selected) return;
    const remainingModels = (selected.enabledModels || []).filter((m) => m !== model);
    updateSelected({
      enabledModels: remainingModels,
      model: selected.model === model ? remainingModels[0] || '' : selected.model,
    });
  };

  // 按需拉取模型：用户展开「启用的模型」下拉时才请求 /models 生成勾选候选，
  // 避免填地址/密钥过程中的无谓请求；同一「地址|密钥」只拉一次，手输项通过并集保留，失败静默。
  const loadModelsOnDemand = async () => {
    if (provider !== 'custom' || !selected) return;
    const base = selected.apiUrl?.trim();
    if (!base) return;
    const apiKey = effectiveKey(selected);
    const sig = base + '|' + apiKey;
    if (sig === lastFetchSigRef.current.get(selected.id)) return;

    setModelsAutoLoading(true);
    try {
      const ids = await fetchOpenAiModelIds(selected.apiUrl, apiKey, selected.apiFormat);
      lastFetchSigRef.current.set(selected.id, sig);
      if (ids.length) {
        applyFetchedModels(ids);
        setTestState('ok');
        setTestMessage(t('set.modelsFetched', { n: ids.length }));
      }
    } catch {
      // 静默失败：多因平台限制浏览器跨域访问 /models，保留预设兜底，用户可手动"测试连接"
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

  const addBackendProfile = (preset = null) => {
    const id = `hosted-${Date.now()}-${customSeq++}`;
    const providerType =
      preset?.apiFormat === 'anthropic'
        ? 'anthropic'
        : preset?.id === 'ollama-local'
        ? 'ollama'
        : 'custom';
    const next = {
      id,
      name: preset ? preset.name : t('set.customProviderDefaultName'),
      provider: providerType,
      apiUrl: preset ? preset.apiUrl : '',
      apiKey: '',
      apiKeyMask: '',
      hasApiKey: false,
      clearApiKey: false,
      models: preset ? [...preset.fallbackModels] : [],
      enabledModels: [],
      model: '',
    };
    setBackendProfiles((prev) => [...prev, next]);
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
    const sig = `${base}|${selectedBackend.apiKey?.trim() || ''}|${selectedBackend.provider}`;
    if (sig === lastBackendFetchSigRef.current.get(selectedBackend.id)) return;

    setBackendModelsLoading(true);
    try {
      const res = await testBackendLlmConfig({
        apiUrl: base,
        apiKey: selectedBackend.clearApiKey ? '' : selectedBackend.apiKey?.trim() || '',
        provider: selectedBackend.provider,
        profileId: selectedBackend.id,
      });
      lastBackendFetchSigRef.current.set(selectedBackend.id, sig);
      const rawIds = (res.data?.data || []).map((m) => m.id).filter(Boolean);
      const ids = filterChatModels(rawIds);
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
    } catch {
      lastBackendFetchSigRef.current.set(selectedBackend.id, sig);
    } finally {
      setBackendModelsLoading(false);
    }
  };

  // 后端模式连接测试：让服务端用当前托管服务的地址/密钥去拉模型列表并探测可用性（绕开浏览器 CORS）。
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
      try {
        const res = await testBackendLlmConfig({
          apiUrl: apiUrlTrimmed,
          apiKey: apiKeyTrimmed,
          provider: selectedBackend.provider,
          profileId: targetId,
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
      } catch {
        // 部分平台不开放 /models，仍继续尝试探测已填模型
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
          model: modelToProbe,
          provider: selectedBackend.provider,
          profileId: targetId,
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

  const handleSave = async () => {
    if (provider === 'custom') {
      // 只保存填写了地址的 profile；当前选中的必须配置完整
      const validProfiles = profiles
        .map((p) => ({ ...p, models: (p.models || []).map((m) => m.trim()).filter(Boolean) }))
        .filter((p) => p.apiUrl?.trim());
      // 一个服务商都没配：不再弹「请至少配置一个服务商」把人拦住——
      // 没有可用服务商时演示模式就是正确答案，直接落库 demo 即可
      if (validProfiles.length === 0) {
        saveConfig({
          provider: 'demo',
          currentModel: 'demo-assistant',
          contextTokens: contextTokens || 8000,
          think,
          temperature,
          topP,
          maxTokens,
          reasoningEffort,
        });
        message.success(t('settingsSaved'));
        setBaseline(formSnapshot);
        onClose();
        return;
      }
      // 规范每个 profile：key 留空沿用旧值；默认模型取启用列表第一个。
      // 启用模型允许一个都不勾——那只是"这家不在聊天页模型选择器里出现"，不是错误
      const normalized = validProfiles.map((p) => {
        const enabled = (p.enabledModels || []).filter((m) => p.models.includes(m));
        return {
          ...p,
          apiKey: effectiveKey(p),
          enabledModels: enabled,
          model: enabled.includes(p.model) ? p.model : enabled[0] || '',
        };
      });
      // 激活的必须是"有启用模型"的那家，否则聊天页无模型可用；
      // 选中的那家没勾模型就顺延到别家，全都没勾就落回演示模式
      const active =
        normalized.find((p) => p.id === selectedId && p.enabledModels.length) ||
        normalized.find((p) => p.enabledModels.length) ||
        null;
      const selectedHasKeyWithoutModel = Boolean(
        selected &&
          selected.apiUrl?.trim() &&
          selected.apiKey?.trim() &&
          !(selected.enabledModels?.length)
      );
      if (selectedHasKeyWithoutModel || (active === null && normalized.some((p) => p.apiKey))) {
        message.warning(t('set.selectModelBeforeSave'));
        return;
      }
      try {
        await saveProfiles(normalized, active?.id || '');
      } catch (error) {
        message.error(t(error instanceof WebCryptoUnavailableError ? 'secureChatRequired' : 'set.saveLocallyFailed'));
        return;
      }
      saveConfig(
        active
          ? {
              provider: 'custom',
              model: active.model,
              currentModel: active.model,
              contextTokens: contextTokens || 8000,
              think,
              temperature,
              topP,
              maxTokens,
              reasoningEffort,
            }
          : {
              provider: 'demo',
              currentModel: 'demo-assistant',
              contextTokens: contextTokens || 8000,
              think,
              temperature,
              topP,
              maxTokens,
              reasoningEffort,
            }
      );
    } else if (provider === 'backend') {
      const validHosted = backendProfiles
        .map((p) => {
          const models = [...new Set((p.models || []).map((m) => m.trim()).filter(Boolean))];
          const enabled = (p.enabledModels || []).filter((m) => models.includes(m));
          const fallbackModel = (p.model || '').trim() || enabled[0] || '';
          const mergedModels = fallbackModel && !models.includes(fallbackModel) ? [...models, fallbackModel] : models;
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
        message.error(t('set.saveToServerFailed', { msg: error.response?.data?.message || error.message }));
        return;
      }
      const savedActiveId = savedRes?.data?.activeProfileId || activeHosted.id;
      saveConfig({
        provider: 'backend',
        backendActiveProfileId: savedActiveId,
        currentModel: activeHosted.model,
        model: activeHosted.model,
        contextTokens: contextTokens || 8000,
        think,
        temperature,
        topP,
        maxTokens,
        reasoningEffort,
      });
    }
    message.success(t('settingsSaved'));
    // 保存成功后重新取基线：留在弹窗里继续调整时，状态条会显示"已保存"
    setBaseline(formSnapshot);
    onClose();
  };

  // 关闭前拦截：有未保存修改时先确认，避免误点遮罩/Esc 丢掉刚填的配置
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
      // 确认框自己不吃 Esc：否则从 Esc 触发时会被同一次按键顺手关掉
      keyboard: false,
      maskClosable: false,
      onOk: onClose,
    });
  };

  const modalThemeClass = isDark ? 'settings-modal settings-modal-dark' : 'settings-modal settings-modal-light';
  const dropdownPopupClass = isDark ? 'settings-modal-dropdown settings-modal-dropdown-dark' : 'settings-modal-dropdown';
  const labelCls = `block text-sm font-medium ${isDark ? 'text-zinc-300' : 'text-zinc-700'}`;
  const helpTextCls = `text-[13px] leading-relaxed ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`;
  // 扁平分区风格：不再用"卡片套卡片"的重边框方块，改成同一层级内用细分割线
  // 区隔各区块，减少不必要的留白与视觉重量，弹窗内容更紧凑
  const sectionCls = `pt-4 mt-4 border-t first:pt-0 first:mt-0 first:border-t-0 ${
    isDark ? 'border-white/10' : 'border-slate-200'
  }`;
  // 只覆盖圆角与配色，左右内边距交给 antd 自己——Input/Password/Select/InputNumber
  // 各自的内边距实现不同，一旦手写 px-* 就会互相错位、文字对不齐
  const inputCls = `text-sm tabular-nums ${classes.themeTransition} ${
    isDark
      ? 'bg-[#121212] text-white border-white/10 focus:bg-[#121212] focus:border-zinc-500 focus:text-white placeholder:text-zinc-600'
      : 'bg-white text-slate-950 border-slate-200 placeholder:text-slate-400'
  }`;
  const successTextCls = isDark ? 'text-emerald-400' : 'text-emerald-700';
  const errorTextCls = isDark ? 'text-red-300' : 'text-red-600';

  const selectedPreset = selected ? PROVIDER_PRESETS.find((p) => p.id === selected.id) : null;

  // 服务商卡片：内置预设在前（按预设表顺序），用户新建的自定义服务商追加在后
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
      name: preset ? preset.name : configured.name,
      preset,
      configured,
      hasKey: !!(configured && (configured.apiKey || configured.hasApiKey)),
      hasEnabledModels: !!configured?.enabledModels?.length,
    };
  });

  // 「服务器托管」跟在服务商列表末尾，只在接了真实后端的部署下出现。
  // 固定收尾，跟在模型服务商后面
  const providerChips = [
    ...(resolveProviderName() === 'demo' || selectedId === DEMO_CHIP_ID
      ? [
          {
            id: DEMO_CHIP_ID,
            isDemo: true,
            name: t('set.demoProvider'),
            hasKey: false,
            hasEnabledModels: false,
          },
        ]
      : []),
    ...chipItems,
    ...(!USE_LOCAL_DATA
      ? [
          {
            id: BACKEND_ID,
            isBackend: true,
            name: t('backendHosted'),
            hasKey: backendProfiles.some((p) => p.hasApiKey || p.apiKey),
            hasEnabledModels: backendProfiles.some((p) => p.enabledModels?.length || p.model),
          },
        ]
      : []),
  ];

  // 通用参数：上下文预算、思考开关与深度、Temperature / Top P / Max Tokens
  const generalParams = (
    <div className={`space-y-3 ${nothingConfigured ? 'opacity-50' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className={labelCls}>{t('set.contextBudget')}</span>
          <InputNumber
            value={contextTokens}
            onChange={(v) => setContextTokens(v)}
            min={1000}
            max={200000}
            step={1000}
            size="small"
            disabled={nothingConfigured}
            className="tabular-nums"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className={labelCls}>{t('set.showThinking')}</span>
            <Switch checked={think} onChange={setThink} disabled={nothingConfigured} />
          </div>
          <div className="flex items-center gap-2">
            <span className={labelCls}>{t('set.reasoningEffort')}</span>
            <Select
              size="small"
              value={reasoningEffort}
              onChange={(v) => setReasoningEffort(v)}
              disabled={nothingConfigured || !think}
              className="w-20"
              classNames={{ popup: { root: dropdownPopupClass } }}
              options={[
                { value: 'low', label: t('set.effortLow') },
                { value: 'medium', label: t('set.effortMedium') },
                { value: 'high', label: t('set.effortHigh') },
              ]}
            />
          </div>
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="flex items-center justify-between sm:justify-start gap-2">
          <span className={labelCls}>{t('set.temperature')}</span>
          <InputNumber
            value={temperature}
            onChange={(v) => setTemperature(v)}
            min={0}
            max={2}
            step={0.1}
            size="small"
            placeholder={t('set.defaultPlaceholder')}
            disabled={nothingConfigured}
            className="w-24 tabular-nums"
          />
        </div>
        <div className="flex items-center justify-between sm:justify-start gap-2">
          <span className={labelCls}>{t('set.topP')}</span>
          <InputNumber
            value={topP}
            onChange={(v) => setTopP(v)}
            min={0}
            max={1}
            step={0.05}
            size="small"
            placeholder={t('set.defaultPlaceholder')}
            disabled={nothingConfigured}
            className="w-24 tabular-nums"
          />
        </div>
        <div className="flex items-center justify-between sm:justify-start gap-2">
          <span className={labelCls}>{t('set.maxTokens')}</span>
          <InputNumber
            value={maxTokens}
            onChange={(v) => setMaxTokens(v)}
            min={64}
            max={128000}
            step={256}
            size="small"
            placeholder={t('set.defaultPlaceholder')}
            disabled={nothingConfigured}
            className="w-28 tabular-nums"
          />
        </div>
      </div>
      {nothingConfigured && (
        <p className={`${helpTextCls} mt-2`}>{t('demoParamsDisabled')}</p>
      )}
    </div>
  );

  return (
    <Modal
      title={
        <span className={`text-base font-semibold tracking-normal ${isDark ? 'text-zinc-100' : 'text-zinc-900'}`}>
          {t('settings')}
        </span>
      }
      open={isOpen}
      onCancel={handleRequestClose}
      /* 误点遮罩/误按 Esc 就丢配置太伤：点空白永远不关；有未保存修改时 Esc 也不关，
         只能走「取消 / ×」，那条路上有二次确认 */
      maskClosable={false}
      keyboard={!dirty}
      footer={
        <div className="flex items-center justify-between gap-3">
          <span
            className={`inline-flex items-center gap-2 text-[13px] ${
              dirty ? (isDark ? 'text-amber-300' : 'text-amber-700') : isDark ? 'text-zinc-500' : 'text-zinc-500'
            }`}
          >
            {dirty ? <span className="h-2 w-2 rounded-full bg-current" /> : <CheckCircle2 size={13} />}
            {dirty ? t('set.unsaved') : t('set.saved')}
          </span>
          <span className="flex items-center gap-2">
            <Button onClick={handleRequestClose} className={isDark ? 'bg-transparent text-zinc-300 border-white/10 hover:bg-white/5' : ''}>
              {t('cancel')}
            </Button>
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
      width={720} /* 小屏由 antd 默认 max-width: calc(100vw - 32px) 收窄 */
      styles={{
        body: {
          backgroundColor: isDark ? '#18181b' : '#ffffff',
          color: isDark ? '#f4f4f5' : '#0f172a',
          maxHeight: '70vh',
          overflowY: 'auto',
        },
        header: {
          backgroundColor: isDark ? '#18181b' : '#ffffff',
          borderBottom: isDark ? '1px solid rgba(255,255,255,0.08)' : '1px solid #e5e5e5',
          paddingBottom: '16px',
        },
        mask: {
          backgroundColor: isDark ? 'rgba(0, 0, 0, 0.68)' : 'rgba(15, 23, 42, 0.36)',
        },
      }}
    >
      <div className="py-5">
        {/* 服务商列表：原来「接口服务提供商」tab 的三个模式收敛到了这一份列表里，
            服务器托管（如有）作为末尾一张卡片。列表始终渲染，否则选中托管后就切不回来了 */}
        <div className={`${sectionCls} space-y-3`}>
          <label className={labelCls}>{t('set.providers')}</label>
              <div className="flex flex-wrap gap-2">
                {providerChips.map((item) => {
                  const isActive = selectedId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (item.isDemo) {
                          setSelectedId(DEMO_CHIP_ID);
                          setTestState('idle');
                          setTestMessage('');
                          return;
                        }
                        if (item.isPreset) applyPreset(item.preset);
                        else setSelectedId(item.id);
                      }}
                      className={`min-h-10 rounded-md border px-2.5 text-[13px] inline-flex items-center gap-1.5 transition-colors duration-150 ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] ${
                        isActive
                          ? isDark
                            ? 'border-blue-400 bg-blue-500/10 text-blue-300'
                            : 'border-blue-500 bg-blue-50 text-blue-600'
                          : isDark
                          ? 'border-white/10 bg-black/20 text-zinc-300 hover:border-zinc-500 hover:text-white'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-950'
                      }`}
                    >
                      {/* 标识仅在"已选启用模型"时出现：实心点=有密钥，空心灰点=已选模型但未填密钥 */}
                      {item.hasEnabledModels && (
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${item.hasKey ? 'bg-emerald-400' : 'bg-stone-400'}`}
                          title={item.hasKey ? t('set.chipKeyAndModel') : t('set.chipModelNoKey')}
                        />
                      )}
                      {item.name}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={addCustomProfile}
                  className={`rounded-md border border-dashed px-2.5 py-1 text-[13px] inline-flex items-center gap-1 transition-colors duration-150 ease-out ${
                    isDark
                      ? 'border-white/20 text-zinc-400 hover:border-zinc-400 hover:text-zinc-100'
                      : 'border-slate-300 text-slate-500 hover:border-slate-400 hover:text-slate-800'
                  }`}
                >
                  <Plus size={14} strokeWidth={1.75} /> {t('set.custom')}
                </button>
              </div>
              {/* 没配任何服务商时当前实际跑的是演示回复。原来这句话挂在「前端演示模式」
                  这个 tab 下，tab 移除后改成按状态出现，用户不至于疑惑回复是哪来的 */}
              {nothingConfigured && (
                <p className={helpTextCls}>
                  {t('demoHint')}
                </p>
              )}
            </div>

            {provider === 'custom' && selected && (
              <>
                {/* 一张卡按填写顺序排：地址 → 密钥 → 模型，最后才是"测试可用性" */}
                <div className={`${sectionCls} space-y-3`}>
                  <div className="flex items-center justify-between">
                    <label className={labelCls}>{selected.name}</label>
                    <div className="flex items-center gap-3">
                      {selectedPreset?.docs && (
                        <a
                          href={selectedPreset.docs}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`inline-flex items-center gap-1 text-[13px] underline underline-offset-4 ${
                            isDark ? 'text-blue-300 hover:text-blue-200' : 'text-blue-600 hover:text-blue-500'
                          }`}
                        >
                          {t('set.getKey')} <ExternalLink size={12} strokeWidth={1.75} />
                        </a>
                      )}
                      {/* 内置预设不可删除，只有自定义服务商能删除 */}
                      {!selectedPreset && (
                        <Popconfirm
                          title={t('set.deleteProviderConfirm', { name: selected.name })}
                          onConfirm={removeSelected}
                          okText={t('delete')}
                          cancelText={t('cancel')}
                        >
                          <button
                            type="button"
                            className={`inline-flex items-center gap-1 text-sm ${
                              isDark ? 'text-rose-300 hover:text-rose-200' : 'text-rose-500 hover:text-rose-400'
                            }`}
                          >
                            <Trash2 size={14} strokeWidth={1.75} /> {t('delete')}
                          </button>
                        </Popconfirm>
                      )}
                    </div>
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
                        value={selected.apiFormat || 'openai'}
                        onChange={(val) => updateSelected({ apiFormat: val === 'anthropic' ? 'anthropic' : '' })}
                        className={`w-full ${inputCls}`}
                        classNames={{ popup: { root: dropdownPopupClass } }}
                        options={[
                          { value: 'openai', label: t('set.openaiCompatible') },
                          { value: 'anthropic', label: t('set.anthropicNative') },
                        ]}
                      />
                    </div>
                  )}
                  <Input
                    value={selected.apiUrl}
                    onChange={(e) => {
                      updateSelected({ apiUrl: e.target.value });
                      setTestState('idle');
                    }}
                    placeholder="https://api.deepseek.com/v1"
                    className={inputCls}
                  />
                  <div className="flex items-center gap-2">
                    <Input.Password
                      value={selected.apiKey}
                      onChange={(e) => {
                        updateSelected({ apiKey: e.target.value, clearApiKey: false });
                        setTestState('idle');
                      }}
                      placeholder={
                        selected.hasApiKey
                          ? selected.apiKeyMask
                            ? t('set.keySavedMaskedPlaceholder', { mask: selected.apiKeyMask })
                            : t('set.keySavedPlaceholder')
                          : 'sk-xxxxxxxx'
                      }
                      className={`flex-1 ${inputCls}`}
                    />
                    {selected.hasApiKey && !selected.clearApiKey && !selected.apiKey && (
                      <Button
                        size="small"
                        onClick={() => {
                          updateSelected({ apiKey: '', hasApiKey: false, apiKeyMask: '', clearApiKey: true });
                          setTestState('idle');
                          setTestMessage('');
                        }}
                        className={`shrink-0 ${
                          isDark ? 'bg-[#121212] text-zinc-300 border-white/10 hover:text-white' : ''
                        }`}
                      >
                        {t('set.clearKey')}
                      </Button>
                    )}
                  </div>
                  <Select
                    mode="tags"
                    value={selected.enabledModels || []}
                    onChange={(vals) => {
                      updateSelected({
                        enabledModels: vals,
                        // 手输的新模型名并入候选，刷新拉取时也不会丢
                        models: [...new Set([...selected.models, ...vals])],
                        model: vals.includes(selected.model) ? selected.model : vals[0] || '',
                      });
                    }}
                    options={selected.models.map((m) => ({ value: m, label: m }))}
                    // 展开下拉时才去平台拉模型列表
                    onOpenChange={(open) => {
                      if (open) loadModelsOnDemand();
                    }}
                    loading={modelsAutoLoading}
                    notFoundContent={modelsAutoLoading ? t('set.fetchingModels') : undefined}
                    placeholder={t('set.selectModels')}
                    className={`w-full ${inputCls}`}
                    classNames={{ popup: { root: dropdownPopupClass } }}
                    showSearch
                    maxTagCount="responsive"
                    allowClear
                    tokenSeparators={[',']}
                  />
                  {selected.apiUrl?.trim() &&
                    (selected.apiKey?.trim() || selected.hasApiKey) &&
                    !(selected.enabledModels?.length) && (
                      <p className={helpTextCls}>{t('set.pickModelHint')}</p>
                    )}
                  
                  {/* 三项填完再验证，所以放在它们下方；按钮右对齐，结果文案排在它左侧 */}
                  <div className="flex flex-row-reverse justify-start items-center gap-3 flex-wrap pt-1">
                
                    {/* 逐个验证勾选项：勾了多个模型时出现；勾上后"测试连接"改为逐一探测 */}
                    {(selected.enabledModels?.length || 0) > 1 && (
                      <Checkbox
                        checked={verifyEachEnabled}
                        disabled={testState === 'testing'}
                        onChange={(e) => {
                          setVerifyEachEnabled(e.target.checked);
                          if (!e.target.checked) setBatchResults({});
                        }}
                        className={isDark ? 'text-zinc-300' : 'text-zinc-600'}
                      >
                        <span className="text-sm">{t('set.verifyAll')}</span>
                      </Checkbox>
                    )}
                      <TestConnection
                      onTest={handleTest}
                      state={testState}
                      message={testMessage}
                      disabled={!selected.apiUrl?.trim()}
                      isDark={isDark}
                      classes={classes}
                      successCls={successTextCls}
                      errorCls={errorTextCls}
                    />
                  </div>
                  {/* 逐个验证的结果列表：✓ 耗时 / ✗ 原因，实时更新 */}
                  {Object.keys(batchResults).length > 0 && (
                    <ul className="space-y-1 pt-1 overflow-y-auto max-h-32">
                      {Object.entries(batchResults).map(([model, result]) => (
                        <li key={model} className="flex items-center gap-2 text-sm">
                          {result.status === 'testing' ? (
                            <Loader2 size={13} className="animate-spin shrink-0 opacity-60" />
                          ) : result.status === 'ok' ? (
                            <CheckCircle2 size={14} strokeWidth={1.75} className="shrink-0 text-emerald-600" />
                          ) : result.status === 'fail' ? (
                            <XCircle size={13} className="shrink-0 text-red-500" />
                          ) : (
                            <span className="inline-block h-[13px] w-[13px] shrink-0 text-center opacity-30">·</span>
                          )}
                          <span className="truncate font-mono">{model}</span>
                          {result.status === 'ok' && (
                            <span className={`${successTextCls} tabular-nums font-mono`}>{result.ms} ms</span>
                          )}
                          {result.status === 'fail' && (
                            <>
                              <span className={`${errorTextCls} truncate`}>{result.error}</span>
                              {/* 删除失败模型：从结果列表与上方启用列表中同步移除 */}
                              <button
                                type="button"
                                onClick={() => removeFailedModel(model)}
                                title={t('delete')}
                                aria-label={`${t('delete')} ${model}`}
                                className={`ml-auto shrink-0 rounded p-1 transition-colors ${
                                  isDark
                                    ? 'text-zinc-500 hover:text-red-300 hover:bg-white/10'
                                    : 'text-gray-400 hover:text-red-500 hover:bg-black/5'
                                }`}
                              >
                                <X size={13} />
                              </button>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className={`${sectionCls}`}>{generalParams}</div>
              </>
            )}

        {provider === 'backend' && (
          <>
            {backendLoadError && (
              <div className={`${sectionCls} text-base ${isDark ? 'text-red-300' : 'text-red-600'}`}>
                {backendLoadError}
              </div>
            )}

            <div className={`${sectionCls} space-y-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className={labelCls}>{t('set.hostedProviders')}</label>
                <Select
                  size="small"
                  value={null}
                  placeholder={t('set.selectHostedPreset')}
                  disabled={backendLoading}
                  onChange={(presetId) => {
                    const preset = PROVIDER_PRESETS.find((p) => p.id === presetId);
                    if (preset) addBackendProfile(preset);
                  }}
                  className="w-40"
                  classNames={{ popup: { root: dropdownPopupClass } }}
                  options={PROVIDER_PRESETS.map((p) => ({ value: p.id, label: p.name }))}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {backendProfiles.map((bp) => {
                  const isActive = (selectedBackend?.id || '') === bp.id;
                  return (
                    <button
                      key={bp.id}
                      type="button"
                      onClick={() => {
                        setBackendActiveId(bp.id);
                        setBackendTestState('idle');
                        setBackendTestMessage('');
                      }}
                      className={`min-h-9 rounded-md border px-2.5 text-[13px] inline-flex items-center gap-1.5 transition-colors duration-150 ease-out ${
                        isActive
                          ? isDark
                            ? 'border-blue-400 bg-blue-500/10 text-blue-300'
                            : 'border-blue-500 bg-blue-50 text-blue-600'
                          : isDark
                          ? 'border-white/10 bg-black/20 text-zinc-300 hover:border-zinc-500 hover:text-white'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-950'
                      }`}
                    >
                      {(bp.enabledModels?.length > 0 || bp.model) && (
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            bp.hasApiKey || bp.apiKey ? 'bg-emerald-400' : 'bg-stone-400'
                          }`}
                        />
                      )}
                      {bp.name || t('set.customProviderDefaultName')}
                    </button>
                  );
                })}
                <button
                  type="button"
                  disabled={backendLoading}
                  onClick={() => addBackendProfile(null)}
                  className={`rounded-md border border-dashed px-2.5 py-1 text-[13px] inline-flex items-center gap-1 transition-colors duration-150 ease-out ${
                    isDark
                      ? 'border-white/20 text-zinc-400 hover:border-zinc-400 hover:text-zinc-100'
                      : 'border-slate-300 text-slate-500 hover:border-slate-400 hover:text-slate-800'
                  }`}
                >
                  <Plus size={14} strokeWidth={1.75} /> {t('set.addHostedProvider')}
                </button>
              </div>
            </div>

            {selectedBackend && (
              <div className={`${sectionCls} space-y-3`}>
                <div className="flex items-center justify-between gap-2">
                  <Input
                    value={selectedBackend.name}
                    onChange={(e) => updateSelectedBackend({ name: e.target.value })}
                    placeholder={t('set.providerNamePlaceholder')}
                    disabled={backendLoading}
                    className={`max-w-xs ${inputCls}`}
                  />
                  <Popconfirm
                    title={t('set.deleteProviderConfirm', { name: selectedBackend.name })}
                    onConfirm={removeSelectedBackend}
                    okText={t('delete')}
                    cancelText={t('cancel')}
                  >
                    <button
                      type="button"
                      className={`inline-flex items-center gap-1 text-sm ${
                        isDark ? 'text-rose-300 hover:text-rose-200' : 'text-rose-500 hover:text-rose-400'
                      }`}
                    >
                      <Trash2 size={14} strokeWidth={1.75} /> {t('delete')}
                    </button>
                  </Popconfirm>
                </div>

                <Radio.Group
                  value={selectedBackend.provider}
                  onChange={(e) => {
                    updateSelectedBackend({ provider: e.target.value });
                    setBackendTestState('idle');
                  }}
                  disabled={backendLoading}
                  className="flex gap-2 w-full"
                >
                  {[
                    { value: 'custom', label: t('set.openaiCompatible') },
                    { value: 'anthropic', label: t('set.anthropicNative') },
                    { value: 'ollama', label: t('set.ollamaNative') },
                  ].map((opt) => (
                    <Radio.Button
                      key={opt.value}
                      value={opt.value}
                      className={`flex-1 text-center py-1 h-auto rounded-md ${classes.themeTransition} ${
                        isDark
                          ? 'bg-[#121212] text-zinc-200 border-white/10 hover:text-white hover:border-zinc-500'
                          : 'bg-white text-zinc-700 border-zinc-200 hover:text-zinc-950 hover:border-zinc-300'
                      }`}
                    >
                      {opt.label}
                    </Radio.Button>
                  ))}
                </Radio.Group>

                <Input
                  value={selectedBackend.apiUrl}
                  onChange={(e) => {
                    updateSelectedBackend({ apiUrl: e.target.value });
                    setBackendTestState('idle');
                  }}
                  placeholder="https://api.deepseek.com/v1"
                  disabled={backendLoading}
                  className={inputCls}
                />

                <div className="flex items-center gap-2">
                  <Input.Password
                    value={selectedBackend.apiKey}
                    onChange={(e) => {
                      updateSelectedBackend({ apiKey: e.target.value, clearApiKey: false });
                      setBackendTestState('idle');
                    }}
                    placeholder={
                      selectedBackend.hasApiKey
                        ? selectedBackend.apiKeyMask
                          ? t('set.keySavedMaskedPlaceholder', { mask: selectedBackend.apiKeyMask })
                          : t('set.keySavedOnServer')
                        : 'sk-xxxxxxxxxxxxxxxxxxxxxxxx'
                    }
                    disabled={backendLoading}
                    className={`flex-1 ${inputCls}`}
                  />
                  {selectedBackend.hasApiKey && !selectedBackend.clearApiKey && !selectedBackend.apiKey && (
                    <Button
                      size="small"
                      disabled={backendLoading}
                      onClick={() => {
                        updateSelectedBackend({
                          apiKey: '',
                          hasApiKey: false,
                          apiKeyMask: '',
                          clearApiKey: true,
                        });
                        setBackendTestState('idle');
                        setBackendTestMessage('');
                      }}
                      className={isDark ? 'bg-[#121212] text-zinc-300 border-white/10 hover:text-white' : ''}
                    >
                      {t('set.clearKey')}
                    </Button>
                  )}
                </div>

                <Select
                  mode="tags"
                  value={selectedBackend.enabledModels || []}
                  onChange={(vals) => {
                    updateSelectedBackend({
                      enabledModels: vals,
                      models: [...new Set([...(selectedBackend.models || []), ...vals])],
                      model: vals.includes(selectedBackend.model) ? selectedBackend.model : vals[0] || '',
                    });
                  }}
                  options={(selectedBackend.models || []).map((m) => ({ value: m, label: m }))}
                  onOpenChange={(open) => {
                    if (open) loadBackendModelsOnDemand();
                  }}
                  loading={backendModelsLoading}
                  notFoundContent={backendModelsLoading ? t('set.fetchingModels') : undefined}
                  placeholder={t('set.backendModelsSelect')}
                  disabled={backendLoading}
                  className={`w-full ${inputCls}`}
                  classNames={{ popup: { root: dropdownPopupClass } }}
                  showSearch
                  maxTagCount="responsive"
                  allowClear
                  tokenSeparators={[',']}
                />

                <div className="flex flex-row-reverse justify-start items-center gap-3 flex-wrap pt-1">
                  <TestConnection
                    onTest={handleBackendTest}
                    state={backendTestState}
                    message={backendTestMessage}
                    disabled={!selectedBackend.apiUrl?.trim() || backendLoading}
                    isDark={isDark}
                    classes={classes}
                    successCls={successTextCls}
                    errorCls={errorTextCls}
                  />
                </div>
              </div>
            )}
          </>
        )}

        {/* 托管模式、以及还没选中任何服务商时，通用参数单独成卡（选中服务商后已并入模型卡） */}
        {(provider === 'backend' || !selected) && (
          <div className={`${sectionCls} space-y-3`}>
            <label className={labelCls}>{t('set.generalParams')}</label>
            {generalParams}
          </div>
        )}
      </div>
    </Modal>
  );
};

export default SettingsModal;
