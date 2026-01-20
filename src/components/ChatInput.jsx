import { useRef, useEffect, useState } from 'react';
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
import { shouldSubmitOnEnter } from '../utils/ime';

const ChatInput = ({
  input,
  setInput,
  handleSubmit,
  isStreaming,
  isSubmitting = false,
  embedded = false,
  // 附件相关（由 ChatInterface 管理状态）
  pendingImages = [],
  pendingFiles = [],
  onAddFiles,
  onRemoveImage,
  onRemoveFile,
  isReadingFiles = false,
  visionWarning = false,
  contextStats = null,
  // 上下文压缩入口
  canCompress = false,
  isCompressing = false,
  onCompressContext,
  // 每会话系统提示词入口（支持 /new 与已持久化的会话）
  showSystemPrompt = false,
  hasSystemPrompt = false,
  onOpenSystemPrompt,
  // 深度思考快捷开关（直连 llmConfig）
  thinkEnabled = false,
  reasoningEffort = 'medium',
  onToggleThink,
  onChangeReasoningEffort,
  // 切换会话或点击预填模板时触发桌面端自动聚焦
  focusSignal = 0,
}) => {
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  // + 按钮弹出菜单：附件与系统提示词入口统一收纳在这里
  const [isPlusMenuOpen, setIsPlusMenuOpen] = useState(false);
  const [isEffortMenuOpen, setIsEffortMenuOpen] = useState(false);
  const plusMenuRef = useRef(null);
  const effortMenuRef = useRef(null);

  useEffect(() => {
    if (!isPlusMenuOpen) return undefined;
    const onPointerDown = (e) => {
      if (!plusMenuRef.current?.contains(e.target)) setIsPlusMenuOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setIsPlusMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isPlusMenuOpen]);

  useEffect(() => {
    if (!isEffortMenuOpen) return undefined;
    const onPointerDown = (e) => {
      if (!effortMenuRef.current?.contains(e.target)) setIsEffortMenuOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setIsEffortMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isEffortMenuOpen]);

  useEffect(() => {
    if (!focusSignal) return;
    if (!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return;
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [focusSignal]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const fit = () => {
      // 容器宽度未就绪（初始隐藏、后台标签页恢复、窗口 resize 过程中）时跳过
      if (!el.clientWidth) return;
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [input]);

  const hasAttachments = pendingImages.length > 0 || pendingFiles.length > 0;
  const canSend = isStreaming || (!isSubmitting && (Boolean(input.trim()) || hasAttachments));

  // 粘贴图片或文件直接作为附件
  const handlePaste = (e) => {
    const files = Array.from(e.clipboardData?.files || []);
    if (files.length) {
      e.preventDefault();
      onAddFiles?.(files);
    }
  };

  const effortOptions = [
    { value: 'low', label: t('set.effortLow') },
    { value: 'medium', label: t('set.effortMedium') },
    { value: 'high', label: t('set.effortHigh') },
  ];
  const currentEffortLabel =
    effortOptions.find((o) => o.value === reasoningEffort)?.label || t('set.effortMedium');

  const composerBox = (
    <form onSubmit={handleSubmit} className={embedded ? 'w-full max-w-[680px] mx-auto' : 'max-w-[720px] mx-auto'}>
      {/* 视觉能力提示：软提醒，不拦截发送 */}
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
        className={`rounded-[18px] border px-3 py-2 transition-[border-color,box-shadow,background-color] duration-150 ease-out ${classes.elevated} ${classes.border} ${
          isDark
            ? 'shadow-[0_6px_18px_-8px_rgba(0,0,0,0.45)] focus-within:border-[#82ba97]/70'
            : 'shadow-[0_4px_14px_-8px_rgba(31,29,26,0.12)] focus-within:border-[#2b5c42]/65'
        }`}
      >
        {/* 附件预览区 */}
        {(hasAttachments || isReadingFiles) && (
          <div className="flex flex-wrap gap-2 px-1 pt-1 pb-2">
            {pendingImages.map((img, i) => (
              <div key={i} className="relative group/thumb">
                <img
                  src={img.dataUrl}
                  alt={img.name}
                  className={`h-14 w-14 rounded-xl object-cover border ${classes.border}`}
                />
                <button
                  type="button"
                  onClick={() => onRemoveImage?.(i)}
                  className="absolute -top-1.5 -right-1.5 rounded-full bg-black/75 text-white p-0.5 opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/thumb:opacity-100 focus-visible:opacity-100 transition-opacity duration-150 ease-out"
                  title={t('removeImage')}
                >
                  <X size={12} strokeWidth={1.6} />
                </button>
              </div>
            ))}
            {pendingFiles.map((file, i) => (
              <div
                key={i}
                className={`relative group/thumb flex items-center gap-2 rounded-xl border px-2.5 py-1.5 max-w-[220px] ${classes.subtle} ${classes.hairline}`}
              >
                <FileText size={15} strokeWidth={1.6} className={`shrink-0 ${classes.mutedText}`} />
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium">{file.name}</div>
                  <div className={`text-xs tabular-nums ${classes.mutedText}`}>
                    {formatFileSize(file.size)}
                    {file.truncated ? ` · ${t('truncatedTag')}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveFile?.(i)}
                  className="absolute -top-1.5 -right-1.5 rounded-full bg-black/75 text-white p-0.5 opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/thumb:opacity-100 focus-visible:opacity-100 transition-opacity duration-150 ease-out"
                  title={t('removeFile')}
                >
                  <X size={12} strokeWidth={1.6} />
                </button>
              </div>
            ))}
            {isReadingFiles && (
              <div className={`flex items-center gap-2 px-2 text-xs ${classes.mutedText}`}>
                <Loader2 size={15} strokeWidth={1.6} className="animate-spin" /> {t('parsingFiles')}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-col gap-1">
          {/* 滚动发生在外层：超过 8 行时内边距留在视口里，第一行不会被上边框切掉 */}
          <div className="min-w-0 flex-1 overflow-y-auto px-1.5 pt-1.5 pb-1" style={{ maxHeight: 'calc(8 * 1.5rem + 0.75rem)' }}>
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                // 输入法组字中的 Enter 只确认候选，不能当成发送
                if (!shouldSubmitOnEnter(e)) return;
                e.preventDefault();
                handleSubmit(e);
              }}
              className={`block w-full resize-none overflow-hidden bg-transparent text-[16px] sm:text-[15px] leading-6 outline-none ${classes.text} ${
                isDark ? 'placeholder:text-[#857f74]' : 'placeholder:text-[#787166]'
              }`}
              placeholder={t('enterMessage')}
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 min-w-0 flex-wrap">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={`${IMAGE_ACCEPT},${FILE_ACCEPT}`}
                className="hidden"
                onChange={(e) => {
                  onAddFiles?.(e.target.files);
                  e.target.value = ''; // 允许重复选择同一文件
                }}
              />
              {/* + 弹出菜单：附件上传与系统提示词入口 */}
              <div className="relative" ref={plusMenuRef}>
                <button
                  type="button"
                  onClick={() => setIsPlusMenuOpen((prev) => !prev)}
                  title={t('moreActions')}
                  aria-label={t('moreActions')}
                  aria-expanded={isPlusMenuOpen}
                  className={`inline-flex h-8 w-8 max-sm:h-10 max-sm:w-10 shrink-0 items-center justify-center rounded-full transition-colors duration-150 ease-out ${classes.focusRing} ${
                    hasSystemPrompt
                      ? classes.accentSoft
                      : `${classes.buttonText} ${classes.buttonHover}`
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
                    className={`absolute bottom-full left-0 mb-2.5 z-30 w-52 rounded-[14px] p-1.5 ${classes.menu}`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setIsPlusMenuOpen(false);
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
                          setIsPlusMenuOpen(false);
                          onOpenSystemPrompt?.();
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-[8px] min-h-10 sm:min-h-9 px-2.5 text-sm transition-colors duration-150 ease-out ${
                          hasSystemPrompt
                            ? classes.accentSoft
                            : `${classes.text} ${classes.buttonHover}`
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
                          setIsPlusMenuOpen(false);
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

              {/* 深度思考快捷开关（类似 ChatGPT 的 Think 胶囊） */}
              {onToggleThink && (
                <div className="relative flex items-center" ref={effortMenuRef}>
                  <button
                    type="button"
                    onClick={onToggleThink}
                    aria-pressed={thinkEnabled}
                    title={thinkEnabled ? t('thinkDisable') : t('thinkEnable')}
                    className={`inline-flex h-8 max-sm:h-10 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors duration-150 ease-out ${classes.focusRing} ${
                      thinkEnabled
                        ? classes.accentSoft
                        : `${classes.buttonText} ${classes.buttonHover}`
                    }`}
                  >
                    <Lightbulb size={14} strokeWidth={1.6} className="shrink-0" />
                    <span>{t('thinkToggle')}</span>
                  </button>
                  {thinkEnabled && onChangeReasoningEffort && (
                    <>
                      <button
                        type="button"
                        onClick={() => setIsEffortMenuOpen((prev) => !prev)}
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
                          className={`absolute bottom-full left-0 mb-2.5 z-30 w-28 rounded-[14px] p-1.5 ${classes.menu}`}
                        >
                          {effortOptions.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => {
                                onChangeReasoningEffort(opt.value);
                                setIsEffortMenuOpen(false);
                              }}
                              className={`flex w-full items-center justify-between rounded-[8px] min-h-9 sm:min-h-8 px-2.5 text-xs transition-colors duration-150 ${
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

              {/* 非空会话下的系统提示词状态胶囊：一键回看/编辑 */}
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
      {/* 上下文用量条：占用 >= 50%、已压缩、已裁剪或存在可压缩消息时出现，支持一键压缩 */}
      {contextStats &&
        contextStats.totalTokens > 0 &&
        (contextStats.droppedCount > 0 ||
          contextStats.isCompressed ||
          contextStats.ratio >= 0.5 ||
          (canCompress && !embedded)) && (
          <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs">
            <div className="inline-flex items-center gap-2 min-w-0">
              <div
                aria-hidden="true"
                className={`h-[3px] w-14 rounded-full overflow-hidden shrink-0 ${classes.subtle}`}
              >
                <div
                  className={`h-full rounded-full transition-[width] duration-200 ${
                    contextStats.droppedCount > 0
                      ? isDark
                        ? 'bg-[#e2b969]'
                        : 'bg-[#8a5b14]'
                      : contextStats.ratio >= 0.8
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
              {contextStats.isCompressed && (
                <span className={classes.accentText}>
                  {t('contextCompressedShort', { n: contextStats.compressedCount })}
                </span>
              )}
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
      {/* 小屏及居中空状态收起免责提示 */}
      {!embedded && (
        <div className={`mt-1.5 text-center text-xs hidden sm:block ${classes.tertiaryText}`}>
          {t('disclaimer')}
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
