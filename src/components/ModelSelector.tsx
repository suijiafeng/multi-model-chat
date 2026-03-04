import React, { useState, useCallback, useRef, useEffect, useMemo, type ReactNode } from 'react';
import { ChevronDown, Check, Settings, Eye, Lightbulb } from 'lucide-react';
import { useTheme, type ThemeClasses } from '../contexts/ThemeContext';
import SettingsModal from './SettingsModal';
import { useLanguage } from '../hooks';
import { useAvailableModels, type ModelGroup } from '../hooks/useAvailableModels';
import { isLikelyVisionModel, isLikelyReasoningModel } from '../utils/modelCapabilities';
import { shouldDismissOnEscape } from '../utils/ime';
import {
  useLlmConfig,
  setCurrentModel,
  setCurrentSelection,
  saveConfig,
  resolveProviderName,
  resolveCurrentModel,
} from '../store/llmConfig';
import type { LlmConfig, ProviderMode } from '../types';

const providerHint = (groups: ModelGroup[] | null, profileId: string, model: string) => {
  const matches = groups?.filter((group) => group.displayModels.includes(model));
  if (!matches || matches.length < 2) return null;
  const active = matches.find((group) => group.id === profileId);
  if (!active) return null;

  const shorten = (name: string) => {
    const chars = Array.from(name || '');
    return chars.length > 10 ? `${chars.slice(0, 4).join('')}…${chars.slice(-4).join('')}` : name;
  };
  const label = shorten(active.name);
  const ambiguous = !label || matches.some((group) => group !== active && shorten(group.name) === label);
  const prefix = ambiguous ? `#${groups ? groups.indexOf(active) + 1 : 1} ` : '';
  return { label: prefix + (label || ''), fullName: prefix + (active.name || '') };
};

interface ModelItemProps {
  model: string;
  isActive: boolean;
  isHighlighted: boolean;
  onClick: () => void;
  onMouseEnter: () => void;
  classes: ThemeClasses;
  t: (key: string) => string;
}

const ModelItem = ({ model, isActive, isHighlighted, onClick, onMouseEnter, classes, t }: ModelItemProps) => {
  const vision = isLikelyVisionModel(model);
  const reasoning = isLikelyReasoningModel(model);

  return (
    <button
      type="button"
      role="option"
      aria-selected={isActive}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      className={`flex min-h-10 sm:min-h-9 w-full items-center justify-between gap-2 text-left px-2.5 py-1.5 mb-0.5 last:mb-0 text-sm leading-5 rounded-[8px] transition-colors duration-150 ease-out ${
        isActive
          ? `${classes.accentSoft} font-medium`
          : isHighlighted
            ? classes.buttonHover.replace(/hover:/g, '')
            : `${classes.text} ${classes.buttonHover}`
      }`}
    >
      <span className="truncate font-mono text-[13px] tabular-nums min-w-0 flex-1">{model}</span>
      <span className="flex items-center gap-1 shrink-0">
        {vision && (
          <span title={t('capVision')} className={classes.tertiaryText}>
            <Eye size={12} strokeWidth={1.6} aria-hidden="true" />
          </span>
        )}
        {reasoning && (
          <span title={t('capReasoning')} className={classes.tertiaryText}>
            <Lightbulb size={12} strokeWidth={1.6} aria-hidden="true" />
          </span>
        )}
        {isActive && <Check size={14} strokeWidth={1.8} className="shrink-0 ml-0.5" />}
      </span>
    </button>
  );
};

const GroupLabel = ({
  name,
  count,
  first,
  classes,
}: {
  name: string;
  count: number;
  first: boolean;
  classes: ThemeClasses;
}) => (
  <div
    className={`px-2 pb-1.5 flex items-center justify-between gap-2 ${
      first ? 'pt-0.5' : `pt-2.5 mt-2 border-t ${classes.hairline}`
    }`}
  >
    <span title={name} className={`text-xs font-medium tracking-normal select-none truncate ${classes.tertiaryText}`}>
      {name}
    </span>
    {count > 0 && (
      <span className={`text-xs font-mono tabular-nums select-none ${classes.tertiaryText}`}>
        {count}
      </span>
    )}
  </div>
);

const EmptyHint = ({
  classes,
  children,
  onClear,
  clearLabel,
}: {
  classes: ThemeClasses;
  children: ReactNode;
  onClear?: () => void;
  clearLabel?: string;
}) => (
  <div className={`px-3 py-4 text-sm text-center ${classes.mutedText}`}>
    <p>{children}</p>
    {onClear && (
      <button
        type="button"
        onClick={onClear}
        className={`mt-2 max-sm:min-h-10 text-sm underline underline-offset-4 ${classes.text}`}
      >
        {clearLabel}
      </button>
    )}
  </div>
);

export interface ModelPickerPanelProps {
  providerName: ProviderMode;
  config: LlmConfig;
  currentModel: string;
  onSelect: (model: string) => void;
  onProfileSelect: (profileId: string, model: string) => void;
  onOpenSettings?: () => void;
  onClose?: () => void;
  compact?: boolean;
}

export const ModelPickerPanel = ({
  providerName,
  config,
  currentModel,
  onSelect,
  onProfileSelect,
  onOpenSettings,
  onClose,
  compact = false,
}: ModelPickerPanelProps) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const listboxRef = useRef<HTMLDivElement | null>(null);

  const {
    customGroups,
    flatModels,
    activeProfileId,
    loadError,
    reload,
  } = useAvailableModels({ providerName, config, enabled: true });

  const navigableItems = useMemo(() => {
    if (customGroups !== null) {
      return customGroups.flatMap((profile) =>
        profile.displayModels.map((model) => ({ profileId: profile.id as string | null, model }))
      );
    }
    return (flatModels || []).map((model) => ({ profileId: null as string | null, model }));
  }, [customGroups, flatModels]);

  useEffect(() => {
    if (!compact) listboxRef.current?.focus();
  }, [compact]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose?.();
      return;
    }
    const list = listboxRef.current;
    const count = navigableItems.length;
    if (!count || !list?.contains(e.target as Node)) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next =
        e.key === 'ArrowDown'
          ? (highlightIdx + 1) % count
          : highlightIdx <= 0
            ? count - 1
            : highlightIdx - 1;
      setHighlightIdx(next);
      list.focus({ preventScroll: true });
      list.querySelectorAll('[role="option"]')[next]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && e.target === list && highlightIdx >= 0) {
      e.preventDefault();
      const chosen = navigableItems[highlightIdx];
      if (!chosen) return;
      if (chosen.profileId) onProfileSelect(chosen.profileId, chosen.model);
      else onSelect(chosen.model);
    }
  };

  let cursor = 0;
  const body = (() => {
    if (customGroups !== null) {
      if (customGroups.length === 0) {
        return (
          <EmptyHint
            classes={classes}
            onClear={onOpenSettings}
            clearLabel={onOpenSettings ? t('configureModel') : undefined}
          >
            {t('noModelsCustom')}
          </EmptyHint>
        );
      }
      return customGroups.map((profile, idx) => (
        <div key={profile.id}>
          <GroupLabel
            name={profile.name}
            count={profile.displayModels.length}
            first={idx === 0}
            classes={classes}
          />
          {profile.displayModels.map((model) => {
            const itemIdx = cursor++;
            return (
              <ModelItem
                key={`${profile.id}:${model}`}
                model={model}
                isActive={profile.id === activeProfileId && currentModel === model}
                isHighlighted={itemIdx === highlightIdx}
                onMouseEnter={() => setHighlightIdx(itemIdx)}
                onClick={() => onProfileSelect(profile.id, model)}
                classes={classes}
                t={t}
              />
            );
          })}
        </div>
      ));
    }

    if (!flatModels || flatModels.length === 0) {
      if (loadError) {
        return (
          <EmptyHint classes={classes} onClear={reload} clearLabel={t('retry')}>
            {t('loadModelsFailed')}
          </EmptyHint>
        );
      }
      return (
        <EmptyHint
          classes={classes}
          onClear={onOpenSettings}
          clearLabel={onOpenSettings ? t('configureModel') : undefined}
        >
          {t('noModelsFlat')}
        </EmptyHint>
      );
    }
    return flatModels.map((model) => {
      const itemIdx = cursor++;
      return (
        <ModelItem
          key={model}
          model={model}
          isActive={currentModel === model}
          isHighlighted={itemIdx === highlightIdx}
          onMouseEnter={() => setHighlightIdx(itemIdx)}
          onClick={() => onSelect(model)}
          classes={classes}
          t={t}
        />
      );
    });
  })();

  return (
    <div onKeyDown={handleKeyDown} className="flex flex-col max-h-full min-h-0">
      <div
        ref={listboxRef}
        tabIndex={-1}
        role="listbox"
        className={`px-2 py-2 overflow-y-auto outline-none ${compact ? 'max-h-[260px]' : ''}`}
      >
        {body}
      </div>
      {onOpenSettings && (
        <div className={`border-t p-1.5 shrink-0 ${classes.hairline}`}>
          <button
            type="button"
            onClick={onOpenSettings}
            className={`flex min-h-10 sm:min-h-9 w-full items-center gap-2 rounded-[8px] px-2.5 text-xs font-medium transition-colors duration-150 ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
          >
            <Settings size={14} strokeWidth={1.6} />
            <span className="truncate">{t('settings')}</span>
          </button>
        </div>
      )}
    </div>
  );
};

const ModelSelector = React.memo(() => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const config = useLlmConfig();
  const providerName = resolveProviderName();
  const currentModel = resolveCurrentModel();
  const { customGroups, activeProfileId } = useAvailableModels({
    providerName,
    config,
    enabled: providerName === 'backend',
  });

  const provider = providerHint(customGroups, activeProfileId, currentModel);
  const modelLabel = provider ? `${currentModel} · ${provider.fullName}` : currentModel;

  const toggleOpen = useCallback(() => setIsOpen((prev) => !prev), []);
  const closePicker = useCallback(() => {
    setIsOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }, []);

  const handleOpenSettings = useCallback(() => {
    setIsOpen(false);
    setIsSettingsOpen(true);
  }, []);

  const handleModelSelect = useCallback(
    (model: string) => {
      setCurrentModel(model);
      closePicker();
    },
    [closePicker]
  );

  const handleProfileModelSelect = useCallback(
    (profileId: string, model: string) => {
      if (providerName === 'backend') {
        saveConfig({ backendActiveProfileId: profileId, model, currentModel: model });
      } else {
        setCurrentSelection(profileId, model);
      }
      closePicker();
    },
    [providerName, closePicker]
  );

  useEffect(() => {
    if (!isOpen) return undefined;
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (shouldDismissOnEscape(e)) {
        e.preventDefault();
        e.stopPropagation();
        closePicker();
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isOpen, closePicker]);

  return (
    <div className="relative min-w-0 max-w-sm" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleOpen}
        aria-label={t('currentModelAria', { model: modelLabel })}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        title={modelLabel}
        className={`flex h-10 max-w-full items-center gap-1.5 rounded-[8px] px-2.5 text-sm font-medium leading-5 ${classes.focusRing} ${classes.text} ${classes.buttonHover} ${classes.themeTransition}`}
      >
        <span className="min-w-0 text-left">
          <span className="block truncate">{currentModel}</span>
          {provider && (
            <span className={`block truncate text-xs leading-4 font-normal ${classes.tertiaryText}`}>
              {provider.label}
            </span>
          )}
        </span>
        <ChevronDown
          size={15}
          strokeWidth={1.6}
          className={`transform transition-transform duration-150 ease-out shrink-0 ${classes.mutedText} ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {isOpen && (
        <div
          className={`fixed inset-x-3 top-[calc(3.5rem+env(safe-area-inset-top)+4px)] sm:inset-x-auto sm:absolute sm:left-0 sm:top-full sm:mt-1.5 sm:w-[300px] max-h-[min(65dvh,420px)] sm:max-h-[min(440px,calc(100dvh-4rem-env(safe-area-inset-top)))] flex flex-col z-50 overflow-hidden rounded-[14px] ${classes.menu} ${classes.text}`}
        >
          <ModelPickerPanel
            providerName={providerName}
            config={config}
            currentModel={currentModel}
            onSelect={handleModelSelect}
            onProfileSelect={handleProfileModelSelect}
            onOpenSettings={handleOpenSettings}
            onClose={closePicker}
          />
        </div>
      )}
      <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
    </div>
  );
});

ModelSelector.displayName = 'ModelSelector';

export default ModelSelector;
