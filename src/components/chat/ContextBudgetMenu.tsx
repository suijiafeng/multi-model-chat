import type { MouseEvent as ReactMouseEvent, Ref } from 'react';
import { Check, Loader2, Minimize2, SlidersHorizontal, Sparkles } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';
import type { ContextWithSummaryStats } from '../../types';

export interface ContextBudgetMenuProps {
  contextStats: ContextWithSummaryStats | null;
  canCompress: boolean;
  isCompressing: boolean;
  isStreaming: boolean;
  isOpen: boolean;
  panelRef: Ref<HTMLDivElement>;
  onToggle: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onClose: () => void;
  onCompressContext?: () => void;
  autoCompress?: boolean;
  onToggleAutoCompress?: () => void;
  onOpenContextSettings?: () => void;
}

const RING_RADIUS = 6.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const ContextBudgetMenu = ({
  contextStats,
  canCompress,
  isCompressing,
  isStreaming,
  isOpen,
  panelRef,
  onToggle,
  onClose,
  onCompressContext,
  autoCompress = false,
  onToggleAutoCompress,
  onOpenContextSettings,
}: ContextBudgetMenuProps) => {
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();

  const visible = Boolean(
    contextStats &&
      contextStats.totalTokens > 0 &&
      (contextStats.isCompressed ||
        canCompress ||
        contextStats.droppedCount > 0 ||
        contextStats.ratio >= 0.65 ||
        isCompressing)
  );
  if (!visible || !contextStats) return null;

  const isWarn = contextStats.droppedCount > 0 || contextStats.ratio >= 0.8;
  const ringProgress = Math.min(1, Math.max(0.08, contextStats.ratio));
  const ariaLabel = [
    t('contextUsage', {
      used: contextStats.keptTokens.toLocaleString(),
      budget: contextStats.budget.toLocaleString(),
    }),
    contextStats.isCompressed ? t('contextCompressedBadge', { n: contextStats.compressedCount }) : '',
    contextStats.droppedCount > 0 ? t('contextTrimmed', { n: contextStats.droppedCount }) : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const showCompressAction = Boolean(onCompressContext && (canCompress || isCompressing));
  const hasActions = Boolean(showCompressAction || onToggleAutoCompress || onOpenContextSettings);

  return (
    <div>
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onToggle}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        title={ariaLabel}
        className={`inline-flex h-8 w-8 max-sm:h-10 max-sm:w-10 shrink-0 items-center justify-center rounded-full transition-colors duration-150 ease-out ${classes.focusRing} ${
          isOpen ? classes.accentSoft : classes.buttonHover
        } ${
          isWarn
            ? isDark
              ? 'text-[#e2b969]'
              : 'text-[#8a5b14]'
            : contextStats.isCompressed
              ? classes.accentText
              : classes.mutedText
        }`}
      >
        {isCompressing ? (
          <Loader2 size={15} strokeWidth={1.7} className="animate-spin" />
        ) : (
          <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true" className="shrink-0">
            <circle
              cx="9"
              cy="9"
              r={RING_RADIUS}
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="2"
            />
            <circle
              cx="9"
              cy="9"
              r={RING_RADIUS}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={RING_CIRCUMFERENCE * (1 - ringProgress)}
              transform="rotate(-90 9 9)"
            />
            {(contextStats.droppedCount > 0 || contextStats.isCompressed) && (
              <circle cx="9" cy="9" r="2" fill="currentColor" />
            )}
          </svg>
        )}
      </button>

      {isOpen && (
        <div
          ref={panelRef}
          role="menu"
          tabIndex={-1}
          aria-label={t('set.contextBudget')}
          className={`fixed z-40 w-64 max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-[14px] p-1.5 outline-none ${classes.menu}`}
        >
          <div className="px-2.5 py-2 space-y-2">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className={classes.mutedText}>{t('set.contextBudget')}</span>
              <span className={`font-mono tabular-nums ${classes.text}`}>
                {contextStats.keptTokens.toLocaleString()} / {contextStats.budget.toLocaleString()}
              </span>
            </div>
            <div
              aria-hidden="true"
              className={`h-1 w-full rounded-full overflow-hidden ${classes.subtle}`}
            >
              <div
                className={`h-full rounded-full transition-[width] duration-200 ${
                  isWarn
                    ? isDark
                      ? 'bg-[#e2b969]'
                      : 'bg-[#8a5b14]'
                    : classes.accentDot
                }`}
                style={{
                  width: `${Math.min(100, Math.max(4, Math.round(contextStats.ratio * 100)))}%`,
                }}
              />
            </div>
            {contextStats.isCompressed && (
              <p className={`text-xs leading-5 tabular-nums ${classes.accentText}`}>
                {t('contextCompressedBadge', { n: contextStats.compressedCount })}
                {contextStats.savedTokens > 0 && (
                  <span className={`ml-1.5 ${classes.mutedText}`}>
                    · {t('contextSavedTokens', { n: contextStats.savedTokens.toLocaleString() })}
                  </span>
                )}
              </p>
            )}
            {contextStats.droppedCount > 0 && (
              <p className={`text-xs leading-5 ${isDark ? 'text-[#e2b969]' : 'text-[#8a5b14]'}`}>
                {t('contextTrimmed', { n: contextStats.droppedCount })}
              </p>
            )}
          </div>

          {hasActions && (
            <>
              <hr aria-hidden="true" className={`my-1 border-0 border-t ${classes.hairline}`} />
              {showCompressAction && onCompressContext && (
                <button
                  role="menuitem"
                  type="button"
                  disabled={isCompressing || isStreaming}
                  onClick={() => {
                    onClose();
                    onCompressContext();
                  }}
                  className={`${classes.menuItem} ${classes.focusRing} transition-colors duration-150 ease-out disabled:opacity-40 disabled:cursor-not-allowed ${classes.text} ${classes.buttonHover}`}
                >
                  {isCompressing ? (
                    <Loader2 size={14} strokeWidth={1.6} className="animate-spin" />
                  ) : (
                    <Minimize2 size={14} strokeWidth={1.6} className={classes.mutedText} />
                  )}
                  <span>{isCompressing ? t('compressing') : t('compressContext')}</span>
                </button>
              )}
              {onToggleAutoCompress && (
                <button
                  role="menuitemcheckbox"
                  type="button"
                  aria-checked={autoCompress}
                  onClick={onToggleAutoCompress}
                  className={`${classes.menuItem} ${classes.focusRing} justify-between transition-colors duration-150 ease-out ${classes.text} ${classes.buttonHover}`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Sparkles
                      size={14}
                      strokeWidth={1.6}
                      className={autoCompress ? classes.accentText : classes.mutedText}
                    />
                    <span className="truncate">{t('set.autoCompress')}</span>
                  </span>
                  {autoCompress && (
                    <Check size={13} strokeWidth={1.9} className={`shrink-0 ${classes.accentText}`} />
                  )}
                </button>
              )}
              {onOpenContextSettings && (
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenContextSettings();
                  }}
                  className={`${classes.menuItem} ${classes.focusRing} transition-colors duration-150 ease-out ${classes.text} ${classes.buttonHover}`}
                >
                  <SlidersHorizontal size={14} strokeWidth={1.6} className={classes.mutedText} />
                  <span>{t('adjustContextBudget')}</span>
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default ContextBudgetMenu;
