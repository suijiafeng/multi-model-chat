import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowUp,
  Square,
  Plus,
  X,
  FileText,
  Loader2,
  TriangleAlert,
  NotebookPen,
  Paperclip,
  Lightbulb,
  ChevronDown,
  Check,
  Minimize2,
  SlidersHorizontal,
} from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import { IMAGE_ACCEPT, FILE_ACCEPT, formatFileSize } from '../utils/attachments';
import { shouldSubmitOnEnter } from '../utils/ime';
import { isFinePointer, supportsFieldSizing } from '../utils/topLayer';
import { useComposerMenu } from './chat/useComposerMenu';
import AttachmentPreviewDialog from './AttachmentPreviewDialog';
import type { ContextWithSummaryStats, FileAttachment, ImageAttachment, ReasoningEffort } from '../types';

const RemoveAttachmentButton = ({
  label,
  name,
  onClick,
}: {
  label: string;
  name?: string;
  onClick: () => void;
}) => (
  <button
    type="button"
    onClick={onClick}
    title={label}
    aria-label={name ? `${label} ${name}` : label}
    className="absolute -top-1.5 -right-1.5 flex size-10 items-start justify-end rounded-[8px] [@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover/thumb:opacity-100 focus-visible:opacity-100 transition-opacity duration-150 ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent)]"
  >
    <span className="rounded-full bg-[#1f1d1a]/85 dark:bg-[#f3efe7]/90 p-0.5 text-[#f7f5f0] dark:text-[#191816]">
      <X size={12} strokeWidth={1.6} />
    </span>
  </button>
);

export interface ChatInputProps {
  input: string;
  setInput: (value: string) => void;
  handleSubmit: (event: FormEvent | React.KeyboardEvent) => void;
  isStreaming: boolean;
  isSubmitting?: boolean;
  embedded?: boolean;
  pendingImages?: ImageAttachment[];
  pendingFiles?: FileAttachment[];
  onAddFiles?: (files: FileList | File[]) => void;
  onRemoveImage?: (index: number) => void;
  onRemoveFile?: (index: number) => void;
  isReadingFiles?: boolean;
  visionWarning?: boolean;
  contextStats?: ContextWithSummaryStats | null;
  canCompress?: boolean;
  isCompressing?: boolean;
  onCompressContext?: () => void;
  showSystemPrompt?: boolean;
  hasSystemPrompt?: boolean;
  onOpenSystemPrompt?: () => void;
  thinkEnabled?: boolean;
  nonReasoningThinkHint?: boolean;
  showReasoningEffort?: boolean;
  reasoningEffort?: ReasoningEffort;
  onToggleThink?: () => void;
  onChangeReasoningEffort?: (effort: ReasoningEffort) => void;
  onOpenContextSettings?: () => void;
  focusSignal?: number;
}

const ChatInput = ({
  input,
  setInput,
  handleSubmit,
  isStreaming,
  isSubmitting = false,
  embedded = false,
  pendingImages = [],
  pendingFiles = [],
  onAddFiles,
  onRemoveImage,
  onRemoveFile,
  isReadingFiles = false,
  visionWarning = false,
  contextStats = null,
  canCompress = false,
  isCompressing = false,
  onCompressContext,
  showSystemPrompt = false,
  hasSystemPrompt = false,
  onOpenSystemPrompt,
  thinkEnabled = false,
  nonReasoningThinkHint = false,
  showReasoningEffort = true,
  reasoningEffort = 'medium',
  onToggleThink,
  onChangeReasoningEffort,
  onOpenContextSettings,
  focusSignal = 0,
}: ChatInputProps) => {
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
  const [previewAttachment, setPreviewAttachment] = useState<FileAttachment | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { menu, composerRef, panelRef, toggleMenu, closeMenu } = useComposerMenu(embedded, textareaRef);
  const isPlusMenuOpen = menu === 'plus';
  const isEffortMenuOpen = menu === 'effort';
  const isContextMenuOpen = menu === 'context';
  const previousFocusSignal = useRef(focusSignal);

  useLayoutEffect(() => {
    const newSignal = previousFocusSignal.current !== focusSignal;
    previousFocusSignal.current = focusSignal;
    if (!focusSignal) return;
    if (!newSignal && !isFinePointer()) return;
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [focusSignal]);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const hasNativeFieldSizing = supportsFieldSizing();
    const fit = () => {
      if (!el.clientWidth) return;
      if (!hasNativeFieldSizing) {
        el.style.height = 'auto';
        el.style.height = `${el.scrollHeight}px`;
      }
      if (document.activeElement === el && el.selectionStart === el.value.length) {
        const viewport = el.parentElement;
        if (viewport) viewport.scrollTop = viewport.scrollHeight;
      }
    };
    fit();
    if (!hasNativeFieldSizing) {
      window.addEventListener('resize', fit);
      return () => window.removeEventListener('resize', fit);
    }
    return undefined;
  }, [input]);

  const hasAttachments = pendingImages.length > 0 || pendingFiles.length > 0;
  const canSend =
    isStreaming || (!isSubmitting && !isReadingFiles && (Boolean(input.trim()) || hasAttachments));

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData?.files || []);
    if (files.length) {
      e.preventDefault();
      onAddFiles?.(files);
    }
  };

  const effortOptions: Array<{ value: ReasoningEffort; label: string }> = [
    { value: 'low', label: t('set.effortLow') },
    { value: 'medium', label: t('set.effortMedium') },
    { value: 'high', label: t('set.effortHigh') },
  ];
  const currentEffortLabel =
    effortOptions.find((o) => o.value === reasoningEffort)?.label || t('set.effortMedium');

  const showContextIndicator = Boolean(
    contextStats &&
      contextStats.totalTokens > 0 &&
      (contextStats.droppedCount > 0 || contextStats.ratio >= 0.65 || isCompressing)
  );
  const isContextWarn = Boolean(
    contextStats && (contextStats.droppedCount > 0 || contextStats.ratio >= 0.8)
  );
  const ringCircumference = 2 * Math.PI * 6.5;
  const ringProgress = contextStats ? Math.min(1, Math.max(0.08, contextStats.ratio)) : 0;
  const contextAriaLabel = contextStats
    ? [
        t('contextUsage', {
          used: contextStats.keptTokens.toLocaleString(),
          budget: contextStats.budget.toLocaleString(),
        }),
        contextStats.droppedCount > 0 ? t('contextTrimmed', { n: contextStats.droppedCount }) : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  const composerBox = (
    <form onSubmit={handleSubmit} className="w-full max-w-[720px] mx-auto">
      {visionWarning && (
        <div
          role="status"
          className={`mb-2 flex items-center gap-2 rounded-[10px] border px-3 py-2 text-xs ${classes.warnNotice}`}
        >
          <TriangleAlert size={15} strokeWidth={1.6} className="shrink-0" />
          <span>{t('visionWarning')}</span>
        </div>
      )}
      <div
        ref={composerRef}
        className={`chat-composer flex flex-col rounded-[20px] sm:rounded-[18px] border px-2.5 sm:px-3 py-2 transition-[border-color,box-shadow,background-color] duration-150 ease-out ${classes.elevated} ${classes.border} focus-within:border-[var(--accent)] ${
          isDark
            ? 'shadow-[0_6px_18px_-8px_rgba(0,0,0,0.45)]'
            : 'shadow-[0_4px_14px_-8px_rgba(31,29,26,0.12)]'
        }`}
      >
        {(hasAttachments || isReadingFiles) && (
          <div className="chat-attachments flex shrink-0 flex-wrap gap-2 px-1 pt-1 pb-2">
            {(() => {
              const seen = new Map<string, number>();
              return pendingImages.map((img, i) => {
                const base = `${img.name}-${img.dataUrl.length}-${img.dataUrl.slice(-16)}`;
                const occ = (seen.get(base) ?? 0) + 1;
                seen.set(base, occ);
                return (
                  <div key={`${base}#${occ}`} className="relative group/thumb">
                    <img
                      src={img.dataUrl}
                      alt={img.name}
                      className={`h-14 w-14 rounded-[10px] object-cover border ${classes.border}`}
                    />
                    <RemoveAttachmentButton
                      label={t('removeImage')}
                      name={img.name}
                      onClick={() => onRemoveImage?.(i)}
                    />
                  </div>
                );
              });
            })()}
            {(() => {
              const seen = new Map<string, number>();
              return pendingFiles.map((file, i) => {
                const base = `${file.name}-${file.size}-${file.kind}`;
                const occ = (seen.get(base) ?? 0) + 1;
                seen.set(base, occ);
                return (
                  <div
                    key={`${base}#${occ}`}
                    className={`relative group/thumb flex items-center rounded-[10px] border max-w-[220px] ${classes.subtle} ${classes.hairline}`}
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewAttachment(file)}
                      title={t('attachmentClickPreview')}
                      className={`flex min-w-0 flex-1 items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left transition-colors ${classes.buttonHover} ${classes.focusRing}`}
                    >
                      <FileText size={15} strokeWidth={1.6} className={`shrink-0 ${classes.mutedText}`} />
                      <div className="chat-file-info min-w-0">
                        <div className="truncate text-xs font-medium">{file.name}</div>
                        <div className={`shrink-0 text-xs tabular-nums ${classes.mutedText}`}>
                          {formatFileSize(file.size)}
                          {file.truncated ? ` · ${t('truncatedTag')}` : ''}
                        </div>
                      </div>
                    </button>
                    <RemoveAttachmentButton
                      label={t('removeFile')}
                      name={file.name}
                      onClick={() => onRemoveFile?.(i)}
                    />
                  </div>
                );
              });
            })()}
            {isReadingFiles && (
              <div className={`flex items-center gap-2 px-2 text-xs ${classes.mutedText}`}>
                <Loader2 size={15} strokeWidth={1.6} className="animate-spin" /> {t('parsingFiles')}
              </div>
            )}
          </div>
        )}

        <div className="flex min-h-0 flex-col gap-1">
          <div
            className="min-h-[34px] min-w-0 overflow-y-auto overscroll-contain px-1.5 pt-1.5 pb-1"
            style={{ maxHeight: 'calc(8 * 1.5rem + 0.75rem)' }}
          >
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (!shouldSubmitOnEnter(e)) return;
                e.preventDefault();
                if (!canSend) return;
                handleSubmit(e);
              }}
              className={`chat-composer-textarea block w-full resize-none overflow-hidden bg-transparent text-[16px] sm:text-body leading-6 outline-none ${classes.text} ${
                isDark ? 'placeholder:text-[#969085]' : 'placeholder:text-[#666057]'
              }`}
              placeholder={t('enterMessage')}
            />
          </div>

          <div className="flex shrink-0 items-center justify-between gap-1.5 sm:gap-2">
            <div className="flex items-center gap-0.5 sm:gap-1 min-w-0">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={`${IMAGE_ACCEPT},${FILE_ACCEPT}`}
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) onAddFiles?.(e.target.files);
                  e.target.value = '';
                }}
              />
              <div>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(event) => toggleMenu('plus', event)}
                  title={t('moreActions')}
                  aria-label={t('moreActions')}
                  aria-haspopup="menu"
                  aria-expanded={isPlusMenuOpen}
                  className={`inline-flex h-8 w-8 max-sm:h-10 max-sm:w-10 shrink-0 items-center justify-center rounded-full transition-colors duration-150 ease-out ${classes.focusRing} ${
                    isPlusMenuOpen ? classes.accentSoft : `${classes.buttonText} ${classes.buttonHover}`
                  }`}
                >
                  <Plus
                    size={17}
                    strokeWidth={1.6}
                    className={`transform transition-transform duration-150 ease-out ${isPlusMenuOpen ? 'rotate-45' : ''}`}
                  />
                </button>
                {isPlusMenuOpen && (
                  <div
                    ref={panelRef}
                    role="menu"
                    tabIndex={-1}
                    aria-label={t('moreActions')}
                    className={`fixed z-40 w-52 overflow-y-auto overscroll-contain rounded-[14px] p-1.5 outline-none ${classes.menu}`}
                  >
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        closeMenu();
                        fileInputRef.current?.click();
                      }}
                      className={`${classes.menuItem} ${classes.focusRing} transition-colors duration-150 ease-out ${classes.text} ${classes.buttonHover}`}
                    >
                      <Paperclip size={15} strokeWidth={1.6} className={classes.mutedText} />
                      <span>{t('addFiles')}</span>
                    </button>
                    {showSystemPrompt && (
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          closeMenu();
                          onOpenSystemPrompt?.();
                        }}
                        className={`${classes.menuItem} ${classes.focusRing} transition-colors duration-150 ease-out ${
                          hasSystemPrompt ? classes.accentSoft : `${classes.text} ${classes.buttonHover}`
                        }`}
                      >
                        <NotebookPen size={15} strokeWidth={1.6} className={hasSystemPrompt ? '' : classes.mutedText} />
                        <span>{t('systemPrompt')}</span>
                      </button>
                    )}
                    {onCompressContext && (
                      <button
                        role="menuitem"
                        type="button"
                        disabled={!canCompress || isCompressing || isStreaming}
                        onClick={() => {
                          closeMenu();
                          onCompressContext();
                        }}
                        className={`${classes.menuItem} ${classes.focusRing} transition-colors duration-150 ease-out disabled:opacity-40 disabled:cursor-not-allowed ${classes.text} ${classes.buttonHover}`}
                      >
                        <Minimize2 size={15} strokeWidth={1.6} className={classes.mutedText} />
                        <span>{t('compressContext')}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {onToggleThink && (
                <div className="flex items-center">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onToggleThink}
                    aria-pressed={thinkEnabled}
                    title={
                      thinkEnabled
                        ? nonReasoningThinkHint
                          ? `${t('thinkDisable')} · ${t('thinkNonReasoningHint')}`
                          : t('thinkDisable')
                        : t('thinkEnable')
                    }
                    className={`inline-flex h-8 max-sm:h-10 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors duration-150 ease-out ${classes.focusRing} ${
                      thinkEnabled ? classes.accentSoft : `${classes.buttonText} ${classes.buttonHover}`
                    }`}
                  >
                    <Lightbulb size={14} strokeWidth={1.6} className="shrink-0" />
                    <span>{t('thinkToggle')}</span>
                  </button>
                  {thinkEnabled && showReasoningEffort && onChangeReasoningEffort && (
                    <>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={(event) => toggleMenu('effort', event)}
                        aria-expanded={isEffortMenuOpen}
                        title={t('set.reasoningEffort')}
                        className={`ml-0.5 inline-flex h-8 max-sm:h-10 items-center gap-1 rounded-full px-2 text-xs font-medium transition-colors duration-150 ease-out ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover}`}
                      >
                        <span>{currentEffortLabel}</span>
                        <ChevronDown
                          size={12}
                          strokeWidth={1.6}
                          className={`transition-transform duration-150 ${isEffortMenuOpen ? 'rotate-180' : ''}`}
                        />
                      </button>
                      {isEffortMenuOpen && (
                        <div
                          ref={panelRef}
                          role="menu"
                          tabIndex={-1}
                          aria-label={t('set.reasoningEffort')}
                          className={`fixed z-40 w-28 overflow-y-auto overscroll-contain rounded-[14px] p-1.5 outline-none ${classes.menu}`}
                        >
                          {effortOptions.map((opt) => (
                            <button
                              key={opt.value}
                              role="menuitemradio"
                              type="button"
                              aria-checked={reasoningEffort === opt.value}
                              onClick={() => {
                                onChangeReasoningEffort(opt.value);
                                closeMenu();
                              }}
                              className={`flex w-full items-center justify-between rounded-[8px] min-h-10 sm:min-h-8 px-2.5 text-xs transition-colors duration-150 ${classes.focusRing} ${
                                reasoningEffort === opt.value
                                  ? `${classes.accentSoft} font-medium`
                                  : `${classes.text} ${classes.buttonHover}`
                              }`}
                            >
                              <span>{opt.label}</span>
                              {reasoningEffort === opt.value && <Check size={12} strokeWidth={1.8} />}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {!embedded && hasSystemPrompt && showSystemPrompt && (
                <button
                  type="button"
                  onClick={onOpenSystemPrompt}
                  aria-label={t('systemPrompt')}
                  title={t('systemPrompt')}
                  className={`relative inline-flex h-10 w-10 sm:h-8 sm:w-auto items-center justify-center gap-1.5 rounded-full sm:px-2.5 text-xs font-medium transition-colors duration-150 ease-out ${classes.focusRing} ${classes.subtle} ${classes.mutedText} ${classes.buttonHover}`}
                >
                  <NotebookPen size={14} strokeWidth={1.6} className="shrink-0 sm:hidden" />
                  <span
                    className={`h-1.5 w-1.5 rounded-full shrink-0 max-sm:absolute max-sm:top-2 max-sm:right-2 ${classes.accentDot}`}
                    aria-hidden="true"
                  />
                  <span className="hidden sm:inline max-w-[96px] truncate">{t('systemPromptShort')}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {showContextIndicator && contextStats && (
                <div>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(event) => toggleMenu('context', event)}
                    aria-label={contextAriaLabel}
                    aria-haspopup="menu"
                    aria-expanded={isContextMenuOpen}
                    title={contextAriaLabel}
                    className={`inline-flex h-8 w-8 max-sm:h-10 max-sm:w-10 shrink-0 items-center justify-center rounded-full transition-colors duration-150 ease-out ${classes.focusRing} ${
                      isContextMenuOpen ? classes.accentSoft : classes.buttonHover
                    } ${
                      isContextWarn
                        ? isDark
                          ? 'text-[#e2b969]'
                          : 'text-[#8a5b14]'
                        : classes.mutedText
                    }`}
                  >
                    {isCompressing ? (
                      <Loader2 size={15} strokeWidth={1.7} className="animate-spin" />
                    ) : (
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 18 18"
                        aria-hidden="true"
                        className="shrink-0"
                      >
                        <circle
                          cx="9"
                          cy="9"
                          r="6.5"
                          fill="none"
                          stroke="currentColor"
                          strokeOpacity="0.22"
                          strokeWidth="2"
                        />
                        <circle
                          cx="9"
                          cy="9"
                          r="6.5"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeDasharray={ringCircumference}
                          strokeDashoffset={ringCircumference * (1 - ringProgress)}
                          transform="rotate(-90 9 9)"
                        />
                        {contextStats.droppedCount > 0 && (
                          <circle cx="9" cy="9" r="2" fill="currentColor" />
                        )}
                      </svg>
                    )}
                  </button>
                  {isContextMenuOpen && (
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
                              isContextWarn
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
                        {contextStats.droppedCount > 0 && (
                          <p
                            className={`text-xs leading-5 ${
                              isDark ? 'text-[#e2b969]' : 'text-[#8a5b14]'
                            }`}
                          >
                            {t('contextTrimmed', { n: contextStats.droppedCount })}
                          </p>
                        )}
                      </div>
                      {(onCompressContext || onOpenContextSettings) && (
                        <div className={`border-t pt-1 mt-0.5 ${classes.hairline}`}>
                          {onCompressContext && (
                            <button
                              role="menuitem"
                              type="button"
                              disabled={!canCompress || isCompressing || isStreaming}
                              onClick={() => {
                                closeMenu();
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
                          {onOpenContextSettings && (
                            <button
                              role="menuitem"
                              type="button"
                              onClick={() => {
                                closeMenu();
                                onOpenContextSettings();
                              }}
                              className={`${classes.menuItem} ${classes.focusRing} transition-colors duration-150 ease-out ${classes.text} ${classes.buttonHover}`}
                            >
                              <SlidersHorizontal size={14} strokeWidth={1.6} className={classes.mutedText} />
                              <span>{t('set.contextBudget')}</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <button
                type="submit"
                aria-label={isStreaming ? t('stopGen') : t('sendMsg')}
                title={isStreaming ? `${t('stopGen')} (Esc)` : `${t('sendMsg')} (Enter)`}
                disabled={!canSend}
                className={`inline-flex h-8 w-8 max-sm:h-10 max-sm:w-10 shrink-0 items-center justify-center rounded-full transition-colors duration-150 ease-out active:scale-95 disabled:cursor-not-allowed disabled:active:scale-100 ${classes.focusRing} ${
                  canSend
                    ? classes.accentBtn
                    : isDark
                      ? 'bg-[#22201d] text-[#857f74]'
                      : 'bg-[#e9e3d8] text-[#787166]'
                }`}
              >
                {isStreaming ? (
                  <Square size={12} strokeWidth={1.6} fill="currentColor" />
                ) : (
                  <ArrowUp size={16} strokeWidth={1.8} />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </form>
  );

  if (embedded) {
    return (
      <>
        {composerBox}
        <AttachmentPreviewDialog
          attachment={previewAttachment}
          onClose={() => setPreviewAttachment(null)}
        />
      </>
    );
  }

  return (
    <div
      className={`relative shrink-0 z-20 px-3 pt-1 md:px-8 pb-[max(0.75rem,env(safe-area-inset-bottom))] ${classes.themeTransition}`}
      style={{
        background: 'linear-gradient(to top, var(--page-bg, #f7f5f0) 74%, transparent)',
      }}
    >
      {composerBox}
      <AttachmentPreviewDialog
        attachment={previewAttachment}
        onClose={() => setPreviewAttachment(null)}
      />
    </div>
  );
};

export default ChatInput;
