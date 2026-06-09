import React, { useState, useRef, useEffect, useMemo, useId, type ReactNode } from 'react';
import { Check, Settings, Eye, Lightbulb, Image as ImageIcon, Search, X } from 'lucide-react';
import { useTheme, type ThemeClasses } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import { useAvailableModels } from '../hooks/useAvailableModels';
import { isLikelyVisionModel, isLikelyReasoningModel, isLikelyImageGenModel } from '../utils/modelCapabilities';
import { isFinePointer } from '../utils/topLayer';
import type { LlmConfig, ProviderMode } from '../types';

const SEARCH_INPUT_THRESHOLD = 6;

interface ModelItemProps {
  id: string;
  model: string;
  isActive: boolean;
  isHighlighted: boolean;
  onClick: () => void;
  onMouseEnter: () => void;
  classes: ThemeClasses;
  t: (key: string) => string;
}

const ModelItem = ({ id, model, isActive, isHighlighted, onClick, onMouseEnter, classes, t }: ModelItemProps) => {
  const vision = isLikelyVisionModel(model);
  const reasoning = isLikelyReasoningModel(model);
  const imageGen = isLikelyImageGenModel(model);

  return (
    <button
      id={id}
      type="button"
      role="option"
      aria-selected={isActive}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      className={`flex min-h-10 sm:min-h-9 w-full items-center justify-between gap-2 text-left px-2.5 py-1.5 mb-0.5 last:mb-0 text-sm leading-5 rounded-[8px] transition-colors duration-150 ease-out ${classes.focusRing} ${
        isActive
          ? `${classes.accentSoft} font-medium`
          : isHighlighted
            ? classes.buttonHover.replace(/hover:/g, '')
            : `${classes.text} ${classes.buttonHover}`
      }`}
    >
      <span className="truncate font-mono text-code tabular-nums min-w-0 flex-1">{model}</span>
      <span className="flex items-center gap-1 shrink-0">
        {imageGen && (
          <span title={t('capImageGen')} className={classes.tertiaryText}>
            <ImageIcon size={12} strokeWidth={1.6} aria-hidden="true" />
          </span>
        )}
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
  missingKey = false,
  onConfigureKey,
  classes,
  isDark,
  t,
}: {
  name: string;
  count: number;
  first: boolean;
  missingKey?: boolean;
  onConfigureKey?: () => void;
  classes: ThemeClasses;
  isDark: boolean;
  t: (key: string) => string;
}) => (
  <div
    className={`px-2 pb-1.5 flex items-center justify-between gap-2 ${
      first ? 'pt-0.5' : `pt-2.5 mt-2 border-t ${classes.hairline}`
    }`}
  >
    <span title={name} className={`text-xs font-medium tracking-normal select-none truncate ${classes.tertiaryText}`}>
      {name}
    </span>
    {missingKey ? (
      onConfigureKey ? (
        <button
          type="button"
          onClick={onConfigureKey}
          className={`shrink-0 rounded px-1 text-xs font-medium underline underline-offset-2 ${
            isDark ? 'text-[#e2b969]' : 'text-[#8a5b14]'
          } ${classes.focusRing}`}
        >
          {t('set.missingKeyBadge')}
        </button>
      ) : (
        <span className={`shrink-0 text-xs font-medium ${isDark ? 'text-[#e2b969]' : 'text-[#8a5b14]'}`}>
          {t('set.missingKeyBadge')}
        </span>
      )
    ) : (
      count > 0 && (
        <span className={`text-xs font-mono tabular-nums select-none ${classes.tertiaryText}`}>
          {count}
        </span>
      )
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
        className={`mt-2 inline-flex min-h-9 max-sm:min-h-10 items-center rounded-[8px] px-2 text-sm underline underline-offset-4 ${classes.text} ${classes.focusRing}`}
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
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const listboxRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const didAutoScrollActiveRef = useRef(false);
  const listId = useId();

  const {
    customGroups,
    flatModels,
    activeProfileId,
    loadError,
    reload,
  } = useAvailableModels({ providerName, config, enabled: true });

  const normalizedQuery = query.trim().toLowerCase();

  const filteredGroups = useMemo(() => {
    if (customGroups === null) return null;
    if (!normalizedQuery) return customGroups;
    return customGroups
      .map((profile) => {
        const providerMatch = profile.name.toLowerCase().includes(normalizedQuery);
        const displayModels = providerMatch
          ? profile.displayModels
          : profile.displayModels.filter((m) => m.toLowerCase().includes(normalizedQuery));
        return { ...profile, displayModels };
      })
      .filter((profile) => profile.displayModels.length > 0);
  }, [customGroups, normalizedQuery]);

  const filteredFlat = useMemo(() => {
    if (!flatModels) return null;
    if (!normalizedQuery) return flatModels;
    return flatModels.filter((m) => m.toLowerCase().includes(normalizedQuery));
  }, [flatModels, normalizedQuery]);

  const totalModelCount = useMemo(() => {
    if (customGroups !== null) return customGroups.reduce((sum, g) => sum + g.displayModels.length, 0);
    return flatModels?.length || 0;
  }, [customGroups, flatModels]);

  const navigableItems = useMemo(() => {
    if (filteredGroups !== null) {
      return filteredGroups
        .filter((profile) => !profile.missingKey)
        .flatMap((profile) =>
          profile.displayModels.map((model) => ({ profileId: profile.id as string | null, model }))
        );
    }
    return (filteredFlat || []).map((model) => ({ profileId: null as string | null, model }));
  }, [filteredGroups, filteredFlat]);

  const clampedHighlight =
    highlightIdx >= 0 && navigableItems.length > 0
      ? Math.min(highlightIdx, navigableItems.length - 1)
      : -1;
  const activeOptionId = clampedHighlight >= 0 ? `${listId}-opt-${clampedHighlight}` : undefined;

  const showSearch = totalModelCount >= SEARCH_INPUT_THRESHOLD || Boolean(query);

  useEffect(() => {
    if (compact) return;
    if (showSearch && isFinePointer() && searchRef.current) {
      searchRef.current.focus({ preventScroll: true });
    } else {
      listboxRef.current?.focus({ preventScroll: true });
    }
  }, [compact, showSearch]);

  useEffect(() => {
    if (didAutoScrollActiveRef.current || normalizedQuery || totalModelCount === 0) return;
    const selectedEl = listboxRef.current?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
    if (selectedEl) {
      didAutoScrollActiveRef.current = true;
      selectedEl.scrollIntoView({ block: 'nearest' });
    }
  }, [totalModelCount, normalizedQuery]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      if (query && document.activeElement === searchRef.current) {
        e.preventDefault();
        e.stopPropagation();
        setQuery('');
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      onClose?.();
      return;
    }
    const list = listboxRef.current;
    const count = navigableItems.length;
    if (!count) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next =
        e.key === 'ArrowDown'
          ? (clampedHighlight + 1) % count
          : clampedHighlight <= 0
            ? count - 1
            : clampedHighlight - 1;
      setHighlightIdx(next);
      list?.querySelectorAll('[role="option"]')[next]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && (e.target === list || e.target === searchRef.current)) {
      const targetIdx = clampedHighlight >= 0 ? clampedHighlight : 0;
      const chosen = navigableItems[targetIdx];
      if (!chosen) return;
      e.preventDefault();
      if (chosen.profileId) onProfileSelect(chosen.profileId, chosen.model);
      else onSelect(chosen.model);
    }
  };

  let cursor = 0;
  const body = (() => {
    if (filteredGroups !== null) {
      if (customGroups && customGroups.length === 0) {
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
      if (filteredGroups.length === 0) {
        return (
          <EmptyHint classes={classes} onClear={() => setQuery('')} clearLabel={t('clearSearch')}>
            {t('noMatchModels')}
          </EmptyHint>
        );
      }
      return filteredGroups.map((profile, idx) => (
        <div key={profile.id}>
          <GroupLabel
            name={profile.name}
            count={profile.displayModels.length}
            first={idx === 0}
            missingKey={profile.missingKey}
            onConfigureKey={onOpenSettings}
            classes={classes}
            isDark={isDark}
            t={t}
          />
          {profile.missingKey ? (
            <div className={`px-2.5 py-1.5 text-xs leading-5 ${classes.mutedText}`}>
              {t('missingKeyPickerHint')}
            </div>
          ) : (
            profile.displayModels.map((model) => {
              const itemIdx = cursor++;
              return (
                <ModelItem
                  key={`${profile.id}:${model}`}
                  id={`${listId}-opt-${itemIdx}`}
                  model={model}
                  isActive={profile.id === activeProfileId && currentModel === model}
                  isHighlighted={itemIdx === clampedHighlight}
                  onMouseEnter={() => setHighlightIdx(itemIdx)}
                  onClick={() => onProfileSelect(profile.id, model)}
                  classes={classes}
                  t={t}
                />
              );
            })
          )}
        </div>
      ));
    }

    if (!filteredFlat || filteredFlat.length === 0) {
      if (normalizedQuery) {
        return (
          <EmptyHint classes={classes} onClear={() => setQuery('')} clearLabel={t('clearSearch')}>
            {t('noMatchModels')}
          </EmptyHint>
        );
      }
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
    return filteredFlat.map((model) => {
      const itemIdx = cursor++;
      return (
        <ModelItem
          key={model}
          id={`${listId}-opt-${itemIdx}`}
          model={model}
          isActive={currentModel === model}
          isHighlighted={itemIdx === clampedHighlight}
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
      {showSearch && (
        <div className={`border-b p-2 shrink-0 ${classes.hairline}`}>
          <div className="relative">
            <Search
              size={14}
              strokeWidth={1.6}
              className={`pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 ${classes.tertiaryText}`}
            />
            <input
              ref={searchRef}
              type="text"
              role="combobox"
              aria-expanded={true}
              aria-controls={listId}
              aria-activedescendant={activeOptionId}
              aria-label={t('searchModels')}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setHighlightIdx(0);
              }}
              placeholder={t('searchModelsPlaceholder')}
              className={`h-9 max-sm:h-10 w-full rounded-[8px] border pl-8 ${
                query ? 'pr-9' : 'pr-2.5'
              } text-[16px] sm:text-xs outline-none focus-visible:border-[var(--focus-ring)] ${classes.input} ${
                isDark ? 'placeholder:text-[#969085]' : 'placeholder:text-[#666057]'
              }`}
            />
            {query && (
              <button
                type="button"
                aria-label={t('clearSearch')}
                onClick={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}
                className={`absolute right-0.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 max-sm:h-9 max-sm:w-9 items-center justify-center rounded-[6px] ${classes.buttonText} ${classes.buttonHover} ${classes.focusRing}`}
              >
                <X size={13} strokeWidth={1.7} />
              </button>
            )}
          </div>
        </div>
      )}
      <div
        ref={listboxRef}
        id={listId}
        tabIndex={-1}
        role="listbox"
        aria-activedescendant={activeOptionId}
        className={`px-2 py-2 overflow-y-auto overscroll-contain outline-none ${compact ? 'max-h-[260px]' : ''}`}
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
