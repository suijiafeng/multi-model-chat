import { useCallback, useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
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
} from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import { IMAGE_ACCEPT, FILE_ACCEPT, formatFileSize } from '../utils/attachments';
import { shouldDismissOnEscape, shouldSubmitOnEnter } from '../utils/ime';
import { supportsFieldSizing } from '../utils/topLayer';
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
    className="absolute -top-1.5 -right-1.5 flex size-10 items-start justify-end rounded-md [@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover/thumb:opacity-100 focus-visible:opacity-100 transition-opacity duration-150 ease-out"
  >
    <span className="rounded-full bg-black/75 p-0.5 text-white">
      <X size={12} strokeWidth={1.6} />
    </span>
  </button>
);

const useComposerMenu = (embedded: boolean, textareaRef: RefObject<HTMLTextAreaElement | null>) => {
  const [menu, setMenu] = useState<'plus' | 'effort' | null>(null);
  const composerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const keyboardOpenRef = useRef(false);

  const closeMenu = useCallback(() => {
    setMenu(null);
    returnFocusRef.current?.focus({ preventScroll: true });
  }, []);

  const toggleMenu = (name: 'plus' | 'effort', event: React.MouseEvent<HTMLButtonElement>) => {
    if (name === menu) {
      closeMenu();
      return;
    }
    triggerRef.current = event.currentTarget;
    keyboardOpenRef.current = event.detail === 0;
    returnFocusRef.current =
      document.activeElement === textareaRef.current ? textareaRef.current : event.currentTarget;
    setMenu(name);
  };

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const composer = composerRef.current;
    const trigger = triggerRef.current;
    if (!menu || !panel || !composer || !trigger) return;

    const viewport = window.visualViewport;
    const position = () => {
      const box = composer.getBoundingClientRect();
      const gap = 8;
      const top = (viewport?.offsetTop ?? 0) + gap;
      const bottom = top + (viewport?.height ?? window.innerHeight) - 2 * gap;
      const above = box.top - gap - top;
      const below = bottom - box.bottom - gap;
      const down = embedded ? below >= 80 || below >= above : above < 80 && below > above;
      const space = down ? below : above;
      panel.style.maxHeight = `${space < 56 ? bottom - top : space}px`;
      const y =
        space < 56
          ? bottom - panel.offsetHeight
          : down
            ? box.bottom + gap
            : box.top - gap - panel.offsetHeight;
      const left = (viewport?.offsetLeft ?? 0) + gap;
      const right = left + (viewport?.width ?? window.innerWidth) - 2 * gap;
      panel.style.top = `${y}px`;
      panel.style.left = `${Math.max(left, Math.min(trigger.getBoundingClientRect().left, right - panel.offsetWidth))}px`;
    };
    const dismissOutside = (event: Event) => {
      const target = event.target as Node | null;
      if (target && !panel.contains(target) && !trigger.contains(target)) setMenu(null);
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (!shouldDismissOnEscape(event)) return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
    };
    position();
    const selected = panel.querySelector<HTMLElement>('[aria-pressed="true"]') || panel.querySelector<HTMLElement>('button');
    (keyboardOpenRef.current ? selected : panel)?.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(composer);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    viewport?.addEventListener('resize', position);
    viewport?.addEventListener('scroll', position);
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    document.addEventListener('keydown', handleEscape, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      viewport?.removeEventListener('resize', position);
      viewport?.removeEventListener('scroll', position);
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
      document.removeEventListener('keydown', handleEscape, true);
    };
  }, [menu, embedded, closeMenu]);

  return { menu, composerRef, panelRef, toggleMenu, closeMenu };
};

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
  reasoningEffort?: ReasoningEffort;
  onToggleThink?: () => void;
  onChangeReasoningEffort?: (effort: ReasoningEffort) => void;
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
  reasoningEffort = 'medium',
  onToggleThink,
  onChangeReasoningEffort,
  focusSignal = 0,
}: ChatInputProps) => {
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { menu, composerRef, panelRef, toggleMenu, closeMenu } = useComposerMenu(embedded, textareaRef);
  const isPlusMenuOpen = menu === 'plus';
  const isEffortMenuOpen = menu === 'effort';
  const previousFocusSignal = useRef(focusSignal);

  useLayoutEffect(() => {
    const newSignal = previousFocusSignal.current !== focusSignal;
    previousFocusSignal.current = focusSignal;
    if (!focusSignal) return;
    if (!newSignal && !window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return;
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
  const canSend = isStreaming || (!isSubmitting && (Boolean(input.trim()) || hasAttachments));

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

  const composerBox = (
    <form onSubmit={handleSubmit} className={embedded ? 'w-full max-w-[680px] mx-auto' : 'max-w-[720px] mx-auto'}>
      {visionWarning && (
        <div
          className={`mb-2 flex items-center gap-2 rounded-xl px-3 py-2 text-xs ${
            isDark ? 'bg-amber-500/10 text-amber-300' : 'bg-amber-50 text-amber-700'
          }`}
        >
          <TriangleAlert size={15} strokeWidth={1.6} className="shrink-0" />
          <span>{t('visionWarning')}</span>
        </div>
      )}
      <div
        ref={composerRef}
        className={`chat-composer flex flex-col rounded-[18px] border px-3 py-2 transition-[border-color,box-shadow,background-color] duration-150 ease-out ${classes.elevated} ${classes.border} ${
          isDark
            ? 'shadow-[0_6px_18px_-8px_rgba(0,0,0,0.45)] focus-within:border-white/40'
            : 'shadow-[0_4px_14px_-8px_rgba(31,29,26,0.12)] focus-within:border-black/50'
        }`}
      >
        {(hasAttachments || isReadingFiles) && (
          <div className="chat-attachments flex shrink-0 flex-wrap gap-2 px-1 pt-1 pb-2">
            {pendingImages.map((img, i) => (
              <div key={i} className="relative group/thumb">
                <img
                  src={img.dataUrl}
                  alt={img.name}
                  className={`h-14 w-14 rounded-xl object-cover border ${classes.border}`}
                />
                <RemoveAttachmentButton
                  label={t('removeImage')}
                  name={img.name}
                  onClick={() => onRemoveImage?.(i)}
                />
              </div>
            ))}
            {pendingFiles.map((file, i) => (
              <div
                key={i}
                className={`relative group/thumb flex items-center gap-2 rounded-xl border px-2.5 py-1.5 max-w-[220px] ${classes.subtle} ${classes.hairline}`}
              >
                <FileText size={15} strokeWidth={1.6} className={`shrink-0 ${classes.mutedText}`} />
                <div className="chat-file-info min-w-0">
                  <div className="truncate text-xs font-medium">{file.name}</div>
                  <div className={`shrink-0 text-xs tabular-nums ${classes.mutedText}`}>
                    {formatFileSize(file.size)}
                    {file.truncated ? ` · ${t('truncatedTag')}` : ''}
                  </div>
                </div>
                <RemoveAttachmentButton
                  label={t('removeFile')}
                  name={file.name}
                  onClick={() => onRemoveFile?.(i)}
                />
              </div>
            ))}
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
                handleSubmit(e);
              }}
              className={`chat-composer-textarea block w-full resize-none overflow-hidden bg-transparent text-[16px] sm:text-[15px] leading-6 outline-none ${classes.text} ${
                isDark ? 'placeholder:text-[#857f74]' : 'placeholder:text-[#787166]'
              }`}
              placeholder={t('enterMessage')}
            />
          </div>

          <div className="flex shrink-0 items-center justify-between gap-2">
            <div className="flex items-center gap-1 min-w-0 flex-wrap">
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
                  aria-expanded={isPlusMenuOpen}
                  className={`inline-flex h-8 w-8 max-sm:h-10 max-sm:w-10 shrink-0 items-center justify-center rounded-full transition-colors duration-150 ease-out ${classes.focusRing} ${
                    hasSystemPrompt ? classes.accentSoft : `${classes.buttonText} ${classes.buttonHover}`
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
                    role="group"
                    tabIndex={-1}
                    aria-label={t('moreActions')}
                    className={`fixed z-40 w-52 overflow-y-auto overscroll-contain rounded-[14px] p-1.5 outline-none ${classes.menu}`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        closeMenu();
                        fileInputRef.current?.click();
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-[8px] min-h-10 sm:min-h-9 px-2.5 text-sm transition-colors duration-150 ease-out ${classes.text} ${classes.buttonHover}`}
                    >
                      <Paperclip size={15} strokeWidth={1.6} className={classes.mutedText} />
                      <span>{t('addFiles')}</span>
                    </button>
                    {showSystemPrompt && (
                      <button
                        type="button"
                        onClick={() => {
                          closeMenu();
                          onOpenSystemPrompt?.();
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-[8px] min-h-10 sm:min-h-9 px-2.5 text-sm transition-colors duration-150 ease-out ${
                          hasSystemPrompt ? classes.accentSoft : `${classes.text} ${classes.buttonHover}`
                        }`}
                      >
                        <NotebookPen size={15} strokeWidth={1.6} className={hasSystemPrompt ? '' : classes.mutedText} />
                        <span>{t('systemPrompt')}</span>
                      </button>
                    )}
                    {onCompressContext && (
                      <button
                        type="button"
                        disabled={!canCompress || isCompressing || isStreaming}
                        onClick={() => {
                          closeMenu();
                          onCompressContext();
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-[8px] min-h-10 sm:min-h-9 px-2.5 text-sm transition-colors duration-150 ease-out disabled:opacity-40 disabled:cursor-not-allowed ${classes.text} ${classes.buttonHover}`}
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
                    title={thinkEnabled ? t('thinkDisable') : t('thinkEnable')}
                    className={`inline-flex h-8 max-sm:h-10 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors duration-150 ease-out ${classes.focusRing} ${
                      thinkEnabled ? classes.accentSoft : `${classes.buttonText} ${classes.buttonHover}`
                    }`}
                  >
                    <Lightbulb size={14} strokeWidth={1.6} className="shrink-0" />
                    <span>{t('thinkToggle')}</span>
                  </button>
                  {thinkEnabled && onChangeReasoningEffort && (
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
                          role="group"
                          tabIndex={-1}
                          aria-label={t('set.reasoningEffort')}
                          className={`fixed z-40 w-28 overflow-y-auto overscroll-contain rounded-[14px] p-1.5 outline-none ${classes.menu}`}
                        >
                          {effortOptions.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              aria-pressed={reasoningEffort === opt.value}
                              onClick={() => {
                                onChangeReasoningEffort(opt.value);
                                closeMenu();
                              }}
                              className={`flex w-full items-center justify-between rounded-[8px] min-h-10 sm:min-h-8 px-2.5 text-xs transition-colors duration-150 ${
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
                  title={t('systemPrompt')}
                  className={`inline-flex h-8 max-sm:h-10 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors duration-150 ease-out ${classes.focusRing} ${classes.subtle} ${classes.mutedText} ${classes.buttonHover}`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full shrink-0 ${classes.accentDot}`}
                    aria-hidden="true"
                  />
                  <span className="max-w-[96px] truncate">{t('systemPromptShort')}</span>
                </button>
              )}
            </div>

            <button
              type="submit"
              aria-label={isStreaming ? t('stopGen') : t('sendMsg')}
              title={isStreaming ? `${t('stopGen')} (Esc)` : `${t('sendMsg')} (Enter)`}
              disabled={!isStreaming && (isSubmitting || (!input.trim() && !hasAttachments))}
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
      {contextStats &&
        contextStats.totalTokens > 0 &&
        (contextStats.droppedCount > 0 || contextStats.ratio >= 0.5 || isCompressing) && (
          <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs">
            <div className="inline-flex items-center gap-2 min-w-0">
              <div
                aria-hidden="true"
                className={`h-[3px] w-14 rounded-full overflow-hidden shrink-0 ${classes.subtle}`}
              >
                <div
                  className={`h-full rounded-full transition-[width] duration-200 ${
                    contextStats.droppedCount > 0 || contextStats.ratio >= 0.8
                      ? isDark
                        ? 'bg-[#e2b969]'
                        : 'bg-[#8a5b14]'
                      : classes.accentDot
                  }`}
                  style={{ width: `${Math.min(100, Math.max(4, Math.round(contextStats.ratio * 100)))}%` }}
                />
              </div>
              <span
                className={`font-mono tabular-nums ${
                  contextStats.droppedCount > 0
                    ? isDark
                      ? 'text-[#e2b969]'
                      : 'text-[#8a5b14]'
                    : classes.mutedText
                }`}
              >
                {contextStats.keptTokens.toLocaleString()} / {contextStats.budget.toLocaleString()}
              </span>
              {contextStats.droppedCount > 0 && (
                <span className={isDark ? 'text-[#e2b969]' : 'text-[#8a5b14]'}>
                  {t('contextTrimmed', { n: contextStats.droppedCount })}
                </span>
              )}
            </div>
            {canCompress && onCompressContext && (
              <button
                type="button"
                disabled={isCompressing || isStreaming}
                onClick={() => onCompressContext()}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 max-sm:min-h-[40px] max-sm:px-3.5 text-xs font-medium transition-colors disabled:opacity-45 ${classes.accentSoft} ${classes.focusRing}`}
              >
                {isCompressing ? (
                  <Loader2 size={11} strokeWidth={1.7} className="animate-spin" />
                ) : (
                  <Minimize2 size={11} strokeWidth={1.7} />
                )}
                <span>{isCompressing ? t('compressing') : t('compressContext')}</span>
              </button>
            )}
          </div>
        )}
    </form>
  );

  if (embedded) return composerBox;

  return (
    <div
      className={`relative shrink-0 z-20 px-3 pt-1 md:px-8 pb-[max(0.75rem,env(safe-area-inset-bottom))] ${classes.themeTransition}`}
      style={{
        background: 'linear-gradient(to top, var(--page-bg, #f7f5f0) 74%, transparent)',
      }}
    >
      {composerBox}
    </div>
  );
};

export default ChatInput;
