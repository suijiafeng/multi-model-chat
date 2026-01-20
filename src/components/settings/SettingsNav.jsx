import { ChevronDown, Plus, Server, SlidersHorizontal } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';

const SettingsNav = ({
  providerChips,
  activePane,
  selectedId,
  isHostedMode,
  backendLoading,
  onSelectChip,
  onAddProvider,
  onSelectPane,
}) => {
  const { isDark, classes } = useTheme();
  const { t } = useLanguage();
  const providersOpen = activePane === 'provider';
  const loading = isHostedMode && backendLoading;
  const selected = providerChips.find((item) => item.id === selectedId);
  const addLabel = isHostedMode ? t('set.addProvider') : t('set.custom');
  const statusDot = (item) => (
    <span
      title={item.hasKey ? t('set.chipKeyAndModel') : t('set.chipModelNoKey')}
      className={`h-1.5 w-1.5 rounded-full ${
        item.hasKey ? 'bg-[#3f6b4e] dark:bg-[#7bb890]' : 'bg-[#66635c] dark:bg-[#9c9a93]'
      }`}
    />
  );
  const itemClasses = (active) =>
    `flex items-center gap-2 rounded-[8px] px-2.5 text-sm font-medium transition-colors duration-150 ease-out ${classes.focusRing} ${
      active
        ? isDark
          ? 'bg-[#2a2723] text-[#f3efe7]'
          : 'bg-[#dfd8cb] text-[#1f1d1a]'
        : `${classes.mutedText} ${classes.buttonHover}`
    }`;

  return (
    <nav
      className={`shrink-0 flex flex-col gap-2 p-2 sm:p-2.5 sm:w-[216px] border-b sm:border-b-0 sm:border-r ${classes.panel} ${classes.hairline}`}
    >
      {/* 桌面侧栏仅滚动服务商列表，通用参数始终可见。 */}
      <div className="hidden sm:flex flex-col gap-1 min-h-0 overflow-y-auto">
        <div className={`px-2.5 py-1 text-xs font-medium ${classes.tertiaryText}`}>
          {t('set.providers')}
        </div>
        {providerChips.map((item) => {
          const isActive = providersOpen && selectedId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectChip(item)}
              aria-pressed={isActive}
              className={`shrink-0 justify-between py-2 text-left ${itemClasses(isActive)}`}
            >
              <span className="truncate">{item.name}</span>
              {item.enabledCount > 0 && (
                <span className="ml-auto flex items-center gap-1.5 shrink-0">
                  {statusDot(item)}
                  <span className={`text-xs font-mono tabular-nums ${classes.tertiaryText}`}>
                    {item.enabledCount}
                  </span>
                </span>
              )}
            </button>
          );
        })}
        <button
          type="button"
          disabled={loading}
          onClick={onAddProvider}
          className={`shrink-0 flex items-center gap-2 rounded-[8px] px-2.5 py-2 text-sm transition-colors disabled:opacity-50 ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
        >
          <Plus size={14} strokeWidth={1.6} />
          <span>{addLabel}</span>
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

      {/* 手机用系统选择器切换服务商，避免长列表挤走通用参数。 */}
      {providersOpen && (
        <div className="flex sm:hidden items-center gap-2">
          <div className="relative flex-1 min-w-0">
            {selected?.enabledCount > 0 && (
              <span className="absolute inset-y-0 left-3 flex items-center pointer-events-none">
                {statusDot(selected)}
              </span>
            )}
            <select
              aria-label={t('set.providers')}
              disabled={loading || !providerChips.length}
              value={selected?.id || ''}
              onChange={(event) => {
                const item = providerChips.find((chip) => chip.id === event.target.value);
                if (item) onSelectChip(item);
              }}
              className={`h-10 w-full appearance-none truncate rounded-[8px] border pr-9 text-base disabled:opacity-50 ${
                selected?.enabledCount > 0 ? 'pl-7' : 'pl-3'
              } ${classes.input} ${classes.focusRing}`}
            >
              {!selected && <option value="" disabled>{t('set.providers')}</option>}
              {providerChips.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}{item.enabledCount > 0 ? ` (${item.enabledCount})` : ''}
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
            onClick={onAddProvider}
            className={`h-10 flex items-center gap-1.5 rounded-[8px] px-2 text-sm disabled:opacity-50 ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
          >
            <Plus size={16} strokeWidth={1.6} />
            {addLabel}
          </button>
        </div>
      )}
    </nav>
  );
};

export default SettingsNav;
