import { useState, useEffect } from 'react';
import { Minimize2, ChevronDown, RotateCcw, Loader2, Check, Pencil } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';

// 会话内的压缩边界指示条：静默折叠在已压缩历史与近期原文之间，
// 支持展开审阅/编辑摘要、继续增量压缩、或一键还原完整上下文（不删任何历史消息）。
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
}) => {
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(contextSummary || '');

  useEffect(() => {
    if (!editing) setDraft(contextSummary || '');
  }, [contextSummary, editing]);

  if (!contextSummary?.trim()) return null;

  const handleSave = async () => {
    const trimmed = draft.trim();
    if (trimmed !== contextSummary) {
      const result = await (trimmed ? onUpdateSummary?.(trimmed) : onClearSummary?.());
      if (!result?.next) return;
    }
    setEditing(false);
  };

  return (
    <div
      className={`my-5 rounded-[10px] border px-3.5 py-2.5 text-xs ${classes.panel} ${classes.border} ${classes.themeTransition}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className={`inline-flex items-center gap-2 text-left min-w-0 font-medium ${classes.text} ${classes.focusRing} rounded-[6px]`}
        >
          <Minimize2 size={13} strokeWidth={1.7} className={`shrink-0 ${classes.accentText}`} />
          <span className="truncate">
            {t('contextCompressedBadge', { n: compressedCount || 0 })}
          </span>
          {savedTokens > 0 && (
            <span className={`font-mono tabular-nums shrink-0 ${classes.mutedText}`}>
              {t('contextSavedTokens', { n: savedTokens.toLocaleString() })}
            </span>
          )}
          <ChevronDown
            size={13}
            strokeWidth={1.7}
            className={`shrink-0 ${classes.mutedText} transition-transform duration-150 ${expanded ? 'rotate-180' : ''}`}
          />
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {canCompress && !boundaryMissing && (
            <button
              type="button"
              disabled={disabled || isCompressing}
              onClick={onCompressMore}
              className={`inline-flex min-h-7 shrink-0 whitespace-nowrap items-center gap-1 rounded-[6px] px-2 font-medium transition-colors disabled:opacity-45 ${classes.accentSoft} ${classes.focusRing}`}
            >
              {isCompressing && <Loader2 size={12} strokeWidth={1.7} className="animate-spin" />}
              <span>{t('compressMore')}</span>
            </button>
          )}
          <button
            type="button"
            disabled={disabled || isCompressing}
            onClick={onClearSummary}
            title={t('restoreFullContext')}
            className={`inline-flex min-h-7 shrink-0 whitespace-nowrap items-center gap-1 rounded-[6px] px-2 transition-colors disabled:opacity-45 ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
          >
            <RotateCcw size={12} strokeWidth={1.7} />
            <span className="hidden sm:inline">{t('restoreFullContext')}</span>
          </button>
        </div>
      </div>

      {expanded && (
        <div className={`mt-2.5 pt-2.5 border-t space-y-2 ${classes.hairline}`}>
          {editing ? (
            <>
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={5}
                className={`w-full rounded-[8px] border px-2.5 py-2 text-[16px] sm:text-xs leading-5 outline-none resize-y ${classes.input} ${classes.focusRing}`}
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    setDraft(contextSummary || '');
                  }}
                  className={`min-h-8 rounded-[6px] px-2.5 font-medium ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
                >
                  {t('cancel')}
                </button>
                <button
                  type="button"
                  disabled={disabled || isCompressing}
                  onClick={handleSave}
                  className={`inline-flex min-h-8 items-center gap-1 rounded-[6px] px-2.5 font-medium ${classes.accentBtn} ${classes.focusRing}`}
                >
                  <Check size={12} strokeWidth={1.8} />
                  <span>{t('save')}</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className={`whitespace-pre-wrap break-words leading-6 ${classes.bodyText}`}>
                {contextSummary}
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className={`min-w-0 ${boundaryMissing ? (isDark ? 'text-[#e2b969]' : 'text-[#8a5b14]') : classes.tertiaryText}`}>
                  {boundaryMissing ? t('compressBoundaryMissingHint') : t('contextSummaryNote')}
                </span>
                <button
                  type="button"
                  disabled={disabled || isCompressing}
                  onClick={() => setEditing(true)}
                  className={`inline-flex min-h-7 shrink-0 whitespace-nowrap items-center gap-1 rounded-[6px] px-2 font-medium ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
                >
                  <Pencil size={11} strokeWidth={1.7} />
                  <span>{t('edit')}</span>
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
