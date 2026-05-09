import { useState } from 'react';
import { Bookmark, Check, ChevronDown, Loader2, Pencil, RotateCcw } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import type { UpdateSessionSummaryResult } from '../hooks/sessionSummary';

export interface ContextSummaryBarProps {
  contextSummary?: string;
  compressedCount?: number;
  savedTokens?: number;
  canCompress?: boolean;
  boundaryMissing?: boolean;
  isCompressing?: boolean;
  disabled?: boolean;
  onCompressMore?: () => void;
  onUpdateSummary?: (text: string) => Promise<{ cancelled?: boolean; next?: UpdateSessionSummaryResult['next'] } | void>;
  onClearSummary?: () => Promise<{ cancelled?: boolean; next?: UpdateSessionSummaryResult['next'] } | void>;
}

const ContextSummaryBar = ({
  contextSummary,
  compressedCount = 0,
  savedTokens = 0,
  canCompress = false,
  boundaryMissing = false,
  isCompressing = false,
  disabled = false,
  onCompressMore,
  onUpdateSummary,
  onClearSummary,
}: ContextSummaryBarProps) => {
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);

  if (!contextSummary?.trim()) return null;

  const busy = disabled || isCompressing;
  const summaryUnchanged = draft !== null && draft.trim() === contextSummary.trim();
  const accent = boundaryMissing
    ? isDark
      ? 'text-[#e2b969]'
      : 'text-[#8a5b14]'
    : classes.accentText;
  const action = `inline-flex min-h-10 sm:min-h-8 items-center gap-1.5 rounded-[8px] px-2 font-medium disabled:opacity-45 disabled:cursor-not-allowed ${classes.focusRing}`;
  const secondary = `${action} ${classes.mutedText} ${classes.buttonHover}`;

  const handleSave = async () => {
    if (draft === null || summaryUnchanged) return;
    const trimmed = draft.trim();
    const result = await (trimmed ? onUpdateSummary?.(trimmed) : onClearSummary?.());
    if (!result?.next) return;
    setDraft(null);
  };

  return (
    <div className="mb-6 min-w-0 text-xs">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className={`min-w-0 flex-1 border-t ${classes.hairline}`} />
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className={`inline-flex min-h-10 sm:min-h-8 min-w-0 items-center gap-2 rounded-[8px] px-2 font-medium ${accent} ${classes.buttonHover} ${classes.focusRing}`}
        >
          <Bookmark size={14} strokeWidth={1.7} className="shrink-0" />
          <span className="truncate">
            {boundaryMissing ? t('contextSummaryInactive') : t('contextCompressedBadge', { n: compressedCount })}
          </span>
          {!boundaryMissing && savedTokens > 0 && (
            <span className={`shrink-0 tabular-nums ${classes.mutedText}`}>
              {t('contextSavedTokens', { n: savedTokens.toLocaleString() })}
            </span>
          )}
          <ChevronDown size={14} strokeWidth={1.7} className={`shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </button>
        <span aria-hidden="true" className={`min-w-0 flex-1 border-t ${classes.hairline}`} />
      </div>

      {expanded && (
        <div className={`mt-2 space-y-3 rounded-[10px] px-4 py-3 ${classes.panel}`}>
          {draft !== null ? (
            <>
              <textarea
                autoFocus
                aria-label={t('contextCompressedBadge', { n: compressedCount })}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                readOnly={busy}
                rows={5}
                className={`block w-full resize-y rounded-[8px] border px-3 py-2 text-base sm:text-sm leading-[22px] sm:leading-[22px] outline-none ${classes.input} ${classes.focusRing}`}
              />
              <div className="flex justify-end gap-2">
                <button type="button" disabled={isCompressing} onClick={() => setDraft(null)} className={secondary}>
                  {t('cancel')}
                </button>
                <button type="button" disabled={busy || summaryUnchanged} onClick={() => void handleSave()} className={`${action} ${classes.accentBtn}`}>
                  <Check size={14} strokeWidth={1.8} />
                  {draft.trim() ? t('save') : t('restoreFullContext')}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className={`whitespace-pre-wrap break-words text-sm leading-[22px] ${classes.bodyText}`}>
                {contextSummary}
              </div>
              <p className={`leading-5 ${boundaryMissing ? accent : classes.mutedText}`}>
                {boundaryMissing ? t('compressBoundaryMissingHint') : t('contextSummaryNote')}
              </p>
              <div className="-mx-2 flex flex-wrap items-center gap-1">
                <button type="button" disabled={busy} onClick={() => setDraft(contextSummary)} className={secondary}>
                  <Pencil size={14} strokeWidth={1.6} />
                  {t('edit')}
                </button>
                {canCompress && !boundaryMissing && (
                  <button type="button" disabled={busy} onClick={onCompressMore} className={secondary}>
                    {isCompressing && <Loader2 size={14} strokeWidth={1.7} className="animate-spin" />}
                    {t('compressMore')}
                  </button>
                )}
                <button type="button" disabled={busy} onClick={onClearSummary} className={`ml-auto ${secondary}`}>
                  <RotateCcw size={14} strokeWidth={1.6} />
                  {t('restoreFullContext')}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default ContextSummaryBar;
