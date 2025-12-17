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
  // 每会话系统提示词入口（支持 /new 与已持久化的会话）
  showSystemPrompt = false,
  hasSystemPrompt = false,
  onOpenSystemPrompt,
}) => {
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  // + 按钮弹出菜单：附件与系统提示词入口统一收纳在这里
  const [isPlusMenuOpen, setIsPlusMenuOpen] = useState(false);
  const plusMenuRef = useRef(null);

  useEffect(() => {
    if (!isPlusMenuOpen) return;
    const onPointerDown = (e) => {
      if (!plusMenuRef.current?.contains(e.target)) setIsPlusMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [isPlusMenuOpen]);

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

  // 粘贴图片（截图等）直接作为附件
  const handlePaste = (e) => {
    const files = Array.from(e.clipboardData?.files || []).filter((f) =>
      f.type.startsWith('image/')
    );
    if (files.length) {
      e.preventDefault();
      onAddFiles?.(files);
    }
  };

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
        className={`rounded-[24px] px-3 py-2 transition-shadow ${classes.elevated} ${classes.themeTransition} ${
          isDark
            ? 'shadow-[0_4px_16px_rgba(0,0,0,0.28),0_0_0_0.5px_rgba(244,243,239,0.11)] focus-within:shadow-[0_4px_18px_rgba(0,0,0,0.34),0_0_0_1px_rgba(138,180,248,0.55)]'
            : 'shadow-[0_2px_8px_rgba(24,24,22,0.05),0_0_0_0.5px_rgba(24,24,22,0.10)] focus-within:shadow-[0_4px_14px_rgba(24,24,22,0.08),0_0_0_1px_rgba(38,89,184,0.45)]'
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

        <div className="flex items-end gap-2">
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
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors duration-150 ease-out ${classes.focusRing} ${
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
                className={`absolute bottom-full left-0 mb-2.5 z-30 w-48 rounded-2xl p-1.5 ${classes.menu}`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setIsPlusMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-[10px] min-h-9 px-2.5 text-sm transition-colors duration-150 ease-out ${classes.text} ${classes.buttonHover}`}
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
                    className={`flex w-full items-center gap-2.5 rounded-[10px] min-h-9 px-2.5 text-sm transition-colors duration-150 ease-out ${
                      hasSystemPrompt
                        ? classes.accentSoft
                        : `${classes.text} ${classes.buttonHover}`
                    }`}
                  >
                    <NotebookPen size={15} strokeWidth={1.6} className={hasSystemPrompt ? '' : classes.mutedText} />
                    <span>{t('systemPrompt')}</span>
                  </button>
                )}
              </div>
            )}
          </div>
          {/* 滚动发生在外层：超过 8 行时内边距留在视口里，第一行不会被上边框切掉 */}
          <div className="min-w-0 flex-1 overflow-y-auto py-1.5" style={{ maxHeight: 'calc(8 * 1.5rem + 0.75rem)' }}>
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
              className={`block w-full resize-none overflow-hidden bg-transparent text-[15px] leading-6 outline-none ${classes.text} ${
                isDark ? 'placeholder:text-[#7d7b74]' : 'placeholder:text-[#87857e]'
              }`}
              placeholder={t('enterMessage')}
            />
          </div>
          <button
            type="submit"
            aria-label={isStreaming ? t('stopGen') : t('sendMsg')}
            disabled={!isStreaming && (isSubmitting || (!input.trim() && !hasAttachments))}
            className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-all duration-150 ease-out active:scale-95 disabled:cursor-not-allowed disabled:active:scale-100 ${classes.focusRing} ${
              canSend
                ? classes.accentBtn
                : isDark
                  ? 'bg-[#252522] text-[#7d7b74]'
                  : 'bg-[#efeee9] text-[#87857e]'
            }`}
          >
            {isStreaming ? (
              <Square size={14} strokeWidth={1.6} fill="currentColor" />
            ) : (
              <ArrowUp size={16} strokeWidth={1.8} />
            )}
          </button>
        </div>
      </div>
      {/* 上下文预算提醒：仅在占用 >= 75% 或已裁剪较早消息时出现，保持日常输入区纯粹 */}
      {contextStats &&
        contextStats.totalTokens > 0 &&
        (contextStats.droppedCount > 0 || contextStats.ratio >= 0.75) && (
          <div
            className={`mt-1.5 text-center text-xs tabular-nums ${
              contextStats.droppedCount > 0
                ? isDark
                  ? 'text-amber-300/90'
                  : 'text-amber-700'
                : classes.mutedText
            }`}
          >
            {t('contextUsage', {
              used: contextStats.keptTokens.toLocaleString(),
              budget: contextStats.budget.toLocaleString(),
            })}
            {contextStats.droppedCount > 0 && (
              <span className="ml-1">
                {t('contextTrimmed', { n: contextStats.droppedCount })}
              </span>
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
        background: 'linear-gradient(to top, var(--page-bg, #fcfcfb) 72%, transparent)',
      }}
    >
      {composerBox}
    </div>
  );
};

export default ChatInput;
