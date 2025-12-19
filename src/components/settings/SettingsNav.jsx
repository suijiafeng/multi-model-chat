import { Plus, SlidersHorizontal } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';

const SettingsNav = ({
  providerChips,
  activePane,
  selectedId,
  selectedBackendId,
  isHostedMode,
  backendLoading,
  onSelectChip,
  onAddProvider,
  onSelectGeneration,
}) => {
  const { isDark, classes } = useTheme();
  const { t } = useLanguage();

  return (
    <nav
      className={`shrink-0 flex sm:flex-col gap-1 overflow-x-auto sm:overflow-y-auto p-2.5 sm:w-[216px] border-b sm:border-b-0 sm:border-r ${classes.panel} ${classes.hairline}`}
    >
      <div className={`hidden sm:block px-2.5 pt-1 pb-1 text-xs font-medium ${classes.tertiaryText}`}>
        {t('set.providers')}
      </div>
      {providerChips.map((item) => {
        const isActive =
          activePane === 'provider' &&
          (item.isHosted ? selectedBackendId === item.id : selectedId === item.id);
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectChip(item)}
            className={`shrink-0 sm:w-full flex items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-xs sm:text-sm font-medium text-left transition-colors duration-150 ease-out ${classes.focusRing} ${
              isActive
                ? isDark
                  ? 'bg-[#2e2e2b] text-[#f4f3ef]'
                  : 'bg-[#e5e3dc] text-[#181816]'
                : `${classes.mutedText} ${classes.buttonHover}`
            }`}
          >
            <span className="truncate">{item.name}</span>
            {item.enabledCount > 0 && (
              <span
                className="ml-auto flex items-center gap-1.5 shrink-0"
                title={item.hasKey ? t('set.chipKeyAndModel') : t('set.chipModelNoKey')}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    item.hasKey
                      ? isDark
                        ? 'bg-[#7bb890]'
                        : 'bg-[#3f6b4e]'
                      : isDark
                        ? 'bg-[#9c9a93]'
                        : 'bg-[#66635c]'
                  }`}
                />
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
        disabled={isHostedMode && backendLoading}
        onClick={onAddProvider}
        className={`shrink-0 sm:w-full flex items-center justify-start gap-1.5 rounded-[10px] px-2.5 py-2 text-xs sm:text-sm text-left transition-colors duration-150 ease-out ${classes.mutedText} ${classes.buttonHover} disabled:opacity-50`}
      >
        <Plus size={14} strokeWidth={1.6} />
        <span>{isHostedMode ? t('set.addProvider') : t('set.custom')}</span>
      </button>

      <div
        className={`hidden sm:block px-2.5 pt-3 pb-1 text-xs font-medium border-t mt-2 ${classes.hairline} ${classes.tertiaryText}`}
      >
        {t('set.generalParams')}
      </div>
      <button
        type="button"
        onClick={onSelectGeneration}
        className={`shrink-0 sm:w-full flex items-center justify-start gap-2 rounded-[10px] px-2.5 py-2 text-xs sm:text-sm font-medium text-left transition-colors duration-150 ease-out ${classes.focusRing} ${
          activePane === 'generation'
            ? isDark
              ? 'bg-[#2e2e2b] text-[#f4f3ef]'
              : 'bg-[#e5e3dc] text-[#181816]'
            : `${classes.mutedText} ${classes.buttonHover}`
        }`}
      >
        <SlidersHorizontal size={14} strokeWidth={1.6} className="shrink-0" />
        <span className="truncate">{t('set.generalParams')}</span>
      </button>
    </nav>
  );
};

export default SettingsNav;
