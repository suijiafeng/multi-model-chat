import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import SettingsModal from './SettingsModal';
import { ModelPickerPanel, type ModelPickerPanelProps } from './ModelPickerPanel';
import { useLanguage } from '../hooks';
import { useAvailableModels, type ModelGroup } from '../hooks/useAvailableModels';
import { shouldDismissOnEscape } from '../utils/ime';
import {
  useLlmConfig,
  setCurrentModel,
  setCurrentSelection,
  saveConfig,
  resolveProviderName,
  resolveCurrentModel,
} from '../store/llmConfig';

export { ModelPickerPanel, type ModelPickerPanelProps };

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

export interface ModelSelectorProps {
  onOpenSettings?: () => void;
}

const ModelSelector = React.memo(({ onOpenSettings }: ModelSelectorProps) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const [localSettingsOpen, setLocalSettingsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const config = useLlmConfig();
  const providerName = resolveProviderName();
  const currentModel = resolveCurrentModel();
  const { customGroups, flatModels, activeProfileId, loaded, loadError } = useAvailableModels({
    providerName,
    config,
    enabled: providerName === 'backend',
  });

  const usableGroups = useMemo(
    () => (customGroups ? customGroups.filter((g) => !g.missingKey) : null),
    [customGroups]
  );
  const hasAnyModel =
    (usableGroups && usableGroups.length > 0) || (flatModels && flatModels.length > 0);
  const isCurrentModelUsable = useMemo(() => {
    if (!currentModel) return false;
    if (usableGroups) return usableGroups.some((g) => g.displayModels.includes(currentModel));
    if (flatModels) return flatModels.includes(currentModel);
    return false;
  }, [currentModel, usableGroups, flatModels]);
  const showLoading = !loaded && !hasAnyModel;
  const showLoadError = loaded && !hasAnyModel && loadError;
  const showUnconfigured = loaded && !hasAnyModel && !loadError;
  const effectiveModel = isCurrentModelUsable
    ? currentModel
    : usableGroups?.[0]?.displayModels[0] || flatModels?.[0] || '';
  const displayModel = showLoading
    ? t('loadingModels')
    : showLoadError
      ? t('loadModelsFailedShort')
      : showUnconfigured
        ? t('selectModelPlaceholder')
        : effectiveModel || t('selectModelPlaceholder');

  const provider =
    showLoading || showLoadError || showUnconfigured
      ? null
      : providerHint(usableGroups, activeProfileId, effectiveModel);
  const modelLabel = provider ? `${displayModel} · ${provider.fullName}` : displayModel;

  const handleOpenSettings = useCallback(() => {
    setIsOpen(false);
    if (onOpenSettings) onOpenSettings();
    else setLocalSettingsOpen(true);
  }, [onOpenSettings]);

  const toggleOpen = useCallback(() => {
    if (showLoading) return;
    if (showUnconfigured) {
      handleOpenSettings();
      return;
    }
    setIsOpen((prev) => !prev);
  }, [showLoading, showUnconfigured, handleOpenSettings]);

  const closePicker = useCallback(() => {
    setIsOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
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
    <div className="relative min-w-0 max-w-full sm:max-w-sm" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleOpen}
        disabled={showLoading}
        aria-label={t('currentModelAria', { model: modelLabel })}
        aria-haspopup={showUnconfigured ? 'dialog' : 'listbox'}
        aria-expanded={showUnconfigured ? undefined : isOpen}
        title={modelLabel}
        className={`flex h-10 max-w-full items-center gap-1.5 rounded-[8px] px-2 sm:px-2.5 text-sm font-medium leading-5 disabled:opacity-60 disabled:cursor-wait ${classes.focusRing} ${classes.text} ${classes.buttonHover} ${classes.themeTransition}`}
      >
        {(showUnconfigured || showLoadError) && (
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full shrink-0 bg-[#8a5b14] dark:bg-[#e2b969]"
          />
        )}
        <span className="min-w-0 text-left">
          <span className={`block truncate ${showLoading || showUnconfigured || showLoadError ? '' : 'font-mono text-code'}`}>
            {displayModel}
          </span>
          {provider && (
            <span className={`block truncate text-xs leading-4 font-normal ${classes.tertiaryText}`}>
              {provider.label}
            </span>
          )}
        </span>
        {!showLoading && !showUnconfigured && (
          <ChevronDown
            size={15}
            strokeWidth={1.6}
            className={`transform transition-transform duration-150 ease-out shrink-0 ${classes.mutedText} ${isOpen ? 'rotate-180' : ''}`}
          />
        )}
      </button>

      {isOpen && (
        <>
          <div
            aria-hidden="true"
            onClick={closePicker}
            className="fixed inset-0 z-40 bg-[var(--dialog-backdrop)] sm:hidden"
          />
          <div
            className={`fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] top-auto max-h-[min(70dvh,480px)] sm:inset-x-auto sm:bottom-auto sm:absolute sm:left-0 sm:top-full sm:mt-1.5 sm:w-[310px] sm:max-h-[min(460px,calc(100dvh-4rem-env(safe-area-inset-top)))] flex flex-col z-50 overflow-hidden rounded-[14px] ${classes.menu} ${classes.text}`}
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
        </>
      )}
      {!onOpenSettings && (
        <SettingsModal isOpen={localSettingsOpen} onClose={() => setLocalSettingsOpen(false)} />
      )}
    </div>
  );
});

ModelSelector.displayName = 'ModelSelector';

export default ModelSelector;
