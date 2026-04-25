import { ArrowLeft, ChevronDown, Plus, Server, SlidersHorizontal } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';

export interface ProviderChip {
  id: string;
  name: string;
  hasKey: boolean;
  requiresKey?: boolean;
  enabledCount: number;
  isShared?: boolean;
}

export type SettingsPane = 'provider' | 'generation' | 'add';

export interface SettingsNavProps {
  providerChips: ProviderChip[];
  activePane: SettingsPane;
  selectedId: string;
  isHostedMode: boolean;
  backendLoading: boolean;
  onSelectChip: (id: string) => void;
  onSelectPane: (pane: SettingsPane) => void;
}

const SettingsNav = ({
  providerChips,
  activePane,
  selectedId,
  isHostedMode,
  backendLoading,
  onSelectChip,
  onSelectPane,
}: SettingsNavProps) => {
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
  const providersOpen = activePane !== 'generation';
  const adding = activePane === 'add';
  const loading = isHostedMode && backendLoading;
  const selected = providerChips.find((item) => item.id === selectedId);

  const renderStatus = (item: ProviderChip) => {
    if (item.isShared) {
      return (
        <span className={`ml-auto shrink-0 text-xs font-normal ${classes.tertiaryText}`}>
          {t('set.sharedBadge')}
        </span>
      );
    }
    const missingKey = item.requiresKey !== false && !item.hasKey;
    if (missingKey && item.enabledCount > 0) {
      return (
        <span
          title={t('set.chipModelNoKey')}
          className={`shrink-0 text-xs font-normal ${isDark ? 'text-[#e2b969]' : 'text-[#8a5b14]'}`}
        >
          {t('set.missingKeyBadge')}
        </span>
      );
    }
    if (item.enabledCount > 0) {
      return (
        <span
          title={t('set.chipKeyAndModel')}
          className={`ml-auto shrink-0 text-xs font-mono tabular-nums ${classes.tertiaryText}`}
        >
          {item.enabledCount}
        </span>
      );
    }
    return null;
  };

  const itemClasses = (active: boolean) =>
    `flex items-center gap-2 rounded-[8px] px-2.5 text-sm transition-colors duration-150 ease-out ${classes.focusRing} ${
      active
        ? `${classes.accentSoft} font-semibold`
        : `font-medium ${classes.mutedText} ${classes.buttonHover}`
    }`;

  return (
    <nav
      aria-label={t('settings')}
      className={`shrink-0 flex flex-col gap-2 p-2 sm:p-2.5 sm:w-[224px] border-b sm:border-b-0 sm:border-r ${classes.panel} ${classes.hairline}`}
    >
      <div className="hidden sm:flex flex-col gap-1 min-h-0 overflow-y-auto">
        <div className={`px-2.5 py-1 text-xs font-medium ${classes.tertiaryText}`}>
          {t('set.providers')}
        </div>
        {providerChips.map((item) => {
          const isActive = activePane === 'provider' && selectedId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectChip(item.id)}
              aria-pressed={isActive}
              className={`shrink-0 justify-between py-2 text-left ${itemClasses(isActive)}`}
            >
              <span className="truncate">{item.name}</span>
              {renderStatus(item)}
            </button>
          );
        })}
        <button
          type="button"
          disabled={loading}
          onClick={() => onSelectPane('add')}
          aria-pressed={adding}
          className={`mt-1 shrink-0 py-2 disabled:opacity-50 ${itemClasses(adding)}`}
        >
          <Plus size={14} strokeWidth={1.6} />
          <span>{t('set.addProvider')}</span>
        </button>
      </div>

      <div className={`grid grid-cols-2 sm:grid-cols-1 gap-1 shrink-0 sm:border-t sm:pt-2 ${classes.hairline}`}>
        <button
          type="button"
          aria-pressed={providersOpen}
          onClick={() => onSelectPane('provider')}
          className={`sm:hidden h-10 justify-center ${itemClasses(providersOpen)}`}
        >
          <Server size={16} strokeWidth={1.6} />
          {t('set.providers')}
        </button>
        <button
          type="button"
          aria-pressed={!providersOpen}
          onClick={() => onSelectPane('generation')}
          className={`h-10 sm:h-9 justify-center sm:justify-start ${itemClasses(!providersOpen)}`}
        >
          <SlidersHorizontal size={16} strokeWidth={1.6} className="shrink-0" />
          <span className="truncate">{t('set.generalParams')}</span>
        </button>
      </div>

      {adding && selected && (
        <button
          type="button"
          onClick={() => onSelectPane('provider')}
          className={`sm:hidden h-10 ${itemClasses(false)}`}
        >
          <ArrowLeft size={16} strokeWidth={1.6} />
          <span className="truncate">{selected.name}</span>
        </button>
      )}
      {activePane === 'provider' && selected && (
        <div className="flex sm:hidden items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <select
              aria-label={t('set.providers')}
              disabled={loading}
              value={selected.id}
              onChange={(event) => onSelectChip(event.target.value)}
              className={`lr-select h-10 w-full truncate rounded-[8px] border pl-3 pr-9 text-base disabled:opacity-50 ${classes.input} ${classes.focusRing}`}
            >
              {providerChips.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                  {item.isShared
                    ? ` (${t('set.sharedBadge')})`
                    : item.enabledCount > 0
                      ? ` (${item.enabledCount})`
                      : ''}
                </option>
              ))}
            </select>
            <ChevronDown
              size={16}
              strokeWidth={1.6}
              className={`absolute right-3 top-3 pointer-events-none ${classes.mutedText}`}
            />
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => onSelectPane('add')}
            className={`h-10 flex items-center gap-1.5 rounded-[8px] px-2.5 text-sm disabled:opacity-50 ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
          >
            <Plus size={16} strokeWidth={1.6} />
            {t('set.addProvider')}
          </button>
        </div>
      )}
    </nav>
  );
};

export default SettingsNav;
