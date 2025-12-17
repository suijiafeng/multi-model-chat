import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { ChevronDown, Check, Search, Settings } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import SettingsModal from './SettingsModal';
import { useLanguage } from '../hooks';
import {
  useLlmConfig,
  setCurrentModel,
  setCurrentSelection,
  saveConfig,
  resolveProviderName,
  resolveCurrentModel,
  DEMO_MODELS,
} from '../store/llmConfig';
import { getBackendLlmProfiles } from '../apis/llm';

const ModelSelector = React.memo(() => {
  const { isDark, classes } = useTheme();
  const [isOpen, setIsOpen] = useState(false);
  // 模型与 API 配置弹窗：入口在下拉面板顶部，与模型搜索同一行
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const containerRef = useRef(null);

  // 订阅配置中心：设置弹窗保存后，这里的 provider / 模型列表 / 当前模型即时更新
  const config = useLlmConfig();
  const providerName = resolveProviderName();
  const currentModel = resolveCurrentModel();

  const toggleOpen = useCallback(() => setIsOpen((prev) => !prev), []);

  const handleOpenSettings = useCallback(() => {
    setIsOpen(false);
    setIsSettingsOpen(true);
  }, []);

  const handleModelSelect = useCallback((model) => {
    setCurrentModel(model);
    setIsOpen(false);
  }, []);

  // 跨服务商选择：切换激活 profile + 模型
  const handleProfileModelSelect = useCallback((profileId, model) => {
    if (providerName === 'backend') {
      saveConfig({ backendActiveProfileId: profileId, model, currentModel: model });
    } else {
      setCurrentSelection(profileId, model);
    }
    setIsOpen(false);
  }, [providerName]);

  // 点击组件外部时收起下拉
  useEffect(() => {
    if (!isOpen) return;
    const onClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [isOpen]);

  return (
    <div className="relative min-w-0" ref={containerRef}>
      <button
        type="button"
        onClick={toggleOpen}
        aria-label={`当前模型 ${currentModel}，点击切换`}
        aria-expanded={isOpen}
        title={currentModel}
        className={`flex h-9 max-w-[190px] items-center gap-1.5 rounded-[10px] px-2.5 text-sm font-medium leading-5 sm:max-w-[260px] ${classes.focusRing} ${classes.text} ${classes.buttonHover} ${classes.themeTransition}`}
      >
        <span className="truncate text-sm">{currentModel}</span>
        <ChevronDown
          size={15}
          strokeWidth={1.6}
          className={`transform transition-transform duration-150 ease-out shrink-0 ${classes.mutedText} ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {isOpen && (
        <div
          className={`absolute left-0 mt-1.5 w-[272px] max-w-[calc(100vw-24px)] max-h-[440px] flex flex-col z-50 overflow-hidden rounded-2xl ${classes.menu} ${classes.text}`}
        >
          <ModelList
            providerName={providerName}
            config={config}
            currentModel={currentModel}
            onSelect={handleModelSelect}
            onProfileSelect={handleProfileModelSelect}
            isDark={isDark}
            classes={classes}
            onOpenSettings={handleOpenSettings}
          />
        </div>
      )}
      <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
    </div>
  );
});

const ModelItem = ({ model, isActive, onClick, classes }) => (
  <button
    type="button"
    onClick={onClick}
    className={`flex min-h-[34px] w-full items-center justify-between text-left px-2.5 py-1.5 mb-0.5 last:mb-0 text-sm leading-5 rounded-[10px] transition-colors duration-150 ease-out ${
      isActive
        ? `${classes.accentSoft} font-medium`
        : `${classes.text} ${classes.buttonHover}`
    }`}
  >
    <span className="truncate font-mono text-[13px] tabular-nums">{model}</span>
    {isActive && <Check size={15} strokeWidth={1.6} className="shrink-0 ml-2" />}
  </button>
);

const GroupLabel = ({ name, first, classes }) => (
  <div
    className={`px-2 pb-1.5 flex items-center gap-2 ${
      first ? 'pt-0.5' : `pt-2.5 mt-2 border-t ${classes.hairline}`
    }`}
  >
    <span className={`text-xs font-medium tracking-normal select-none truncate ${classes.tertiaryText}`}>
      {name}
    </span>
  </div>
);

const EmptyHint = ({ classes, children, onClear, clearLabel }) => (
  <div className={`px-3 py-4 text-sm text-center ${classes.mutedText}`}>
    <p>{children}</p>
    {onClear && (
      <button
        type="button"
        onClick={onClear}
        className={`mt-2 text-sm underline underline-offset-4 ${classes.text}`}
      >
        {clearLabel}
      </button>
    )}
  </div>
);

const ModelList = ({ providerName, config, currentModel, onSelect, onProfileSelect, classes, onOpenSettings }) => {
  const { t } = useLanguage();
  const [remoteModels, setRemoteModels] = useState(null);
  const [backendProfiles, setBackendProfiles] = useState(null);
  const [query, setQuery] = useState('');

  // ollama / backend（服务器托管）模式的模型列表来自后端，需异步拉取
  useEffect(() => {
    if (providerName !== 'ollama' && providerName !== 'backend') return;
    let cancelled = false;
    if (providerName === 'backend') {
      getBackendLlmProfiles()
        .then((res) => {
          if (cancelled) return;
          const list = Array.isArray(res?.data?.profiles) ? res.data.profiles : [];
          if (list.length > 0) {
            setBackendProfiles(list);
          }
        })
        .catch(() => {});
    }
    import('../apis/models').then(({ getModels }) =>
      getModels()
        .then((res) => {
          const ids = (res?.data?.data || []).map((m) => m.id).filter(Boolean);
          if (!cancelled && ids.length) setRemoteModels(ids);
        })
        .catch(() => {})
    );
    return () => {
      cancelled = true;
    };
  }, [providerName, config.backendActiveProfileId, config.currentModel]);

  const customGroups = useMemo(() => {
    if (providerName === 'custom') {
      return config.profiles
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
    return remoteModels || config.models;
  }, [customGroups, providerName, remoteModels, config.model, config.models]);

  const q = query.trim().toLowerCase();
  const filteredGroups = customGroups
    ?.map((g) => ({
      ...g,
      displayModels: q
        ? g.displayModels.filter(
            (m) => m.toLowerCase().includes(q) || g.name.toLowerCase().includes(q)
          )
        : g.displayModels,
    }))
    .filter((g) => g.displayModels.length > 0);
  const filteredFlat = q
    ? flatModels?.filter((m) => m.toLowerCase().includes(q))
    : flatModels;

  const body = (() => {
    if (customGroups !== null) {
      if (customGroups.length === 0) {
        return <EmptyHint classes={classes}>{t('noModelsCustom')}</EmptyHint>;
      }
      if (!filteredGroups || filteredGroups.length === 0) {
        return (
          <EmptyHint classes={classes} onClear={() => setQuery('')} clearLabel={t('clearSearch')}>
            {t('noMatchModels')}
          </EmptyHint>
        );
      }
      const activeId =
        providerName === 'backend'
          ? config.backendActiveProfileId || customGroups[0]?.id
          : config.activeProfileId;
      return filteredGroups.map((profile, idx) => (
        <div key={profile.id}>
          <GroupLabel name={profile.name} first={idx === 0} classes={classes} />
          {profile.displayModels.map((model) => (
            <ModelItem
              key={`${profile.id}:${model}`}
              model={model}
              isActive={profile.id === activeId && currentModel === model}
              onClick={() => onProfileSelect(profile.id, model)}
              classes={classes}
            />
          ))}
        </div>
      ));
    }

    if (!flatModels || flatModels.length === 0) {
      return <EmptyHint classes={classes}>{t('noModelsFlat')}</EmptyHint>;
    }
    if (!filteredFlat || filteredFlat.length === 0) {
      return (
        <EmptyHint classes={classes} onClear={() => setQuery('')} clearLabel={t('clearSearch')}>
          {t('noMatchModels')}
        </EmptyHint>
      );
    }
    return filteredFlat.map((model) => (
      <ModelItem
        key={model}
        model={model}
        isActive={currentModel === model}
        onClick={() => onSelect(model)}
        classes={classes}
      />
    ));
  })();

  return (
    <>
      <div className={`sticky top-0 z-10 px-2.5 py-2 border-b flex items-center gap-1.5 ${classes.elevated} ${classes.hairline}`}>
        <div className={`flex flex-1 min-w-0 items-center gap-2 rounded-[10px] px-2.5 py-1.5 ${classes.subtle}`}>
          <Search size={14} strokeWidth={1.6} className={`shrink-0 ${classes.tertiaryText}`} />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('searchModels')}
            className={`w-full bg-transparent text-xs outline-none ${classes.text} placeholder:text-[#87857e] dark:placeholder:text-[#7d7b74]`}
          />
        </div>
        <button
          type="button"
          onClick={onOpenSettings}
          title={t('settings')}
          aria-label={t('settings')}
          className={`shrink-0 inline-flex h-8 w-8 items-center justify-center rounded-[10px] transition-colors duration-150 ${classes.buttonText} ${classes.buttonHover}`}
        >
          <Settings size={15} strokeWidth={1.6} />
        </button>
      </div>
      <div className="px-2 py-2 overflow-y-auto">{body}</div>
    </>
  );
};

ModelSelector.displayName = 'ModelSelector';

export default ModelSelector;
