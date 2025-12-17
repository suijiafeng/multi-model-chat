import React, { useState, useRef, useEffect } from 'react';
import { Popconfirm, Modal, message as antdMessage } from 'antd';
import { useTheme } from '../contexts/ThemeContext';
import {
  Copy,
  Check,
  RefreshCw,
  Pencil,
  StepForward,
  AlertTriangle,
  ChevronDown,
  Trash2,
  FileText,
} from 'lucide-react';
import MarkdownRenderer from './MarkdownRenderer';
import { formatFileSize } from '../utils/attachments';
import { shouldSubmitOnEnter } from '../utils/ime';
import { copyText } from '../utils/clipboard';
import { useLanguage } from '../hooks';

// 还没收到第一个字符前展示的 Shimmer 等待提示；超过该秒数后附带已等待秒数
const SLOW_HINT_SECONDS = 8;

const LoadingIndicator = ({ elapsed, t }) => (
  <div data-elapsed={elapsed} className="py-1 text-sm">
    <span className="thinking-shimmer font-medium">
      {elapsed >= SLOW_HINT_SECONDS ? t('slowResponse', { s: elapsed }) : t('thinkingStart')}
    </span>
  </div>
);

// 秒数 → m′s″ 展示（文案走 i18n）
const formatSeconds = (s, t) =>
  s >= 60 ? t('timeMinSec', { m: Math.floor(s / 60), s: s % 60 }) : t('timeSec', { s });

// 操作栏里的小图标按钮
const ActionButton = ({ title, onClick, classes, children }) => (
  <button
    type="button"
    title={title}
    onClick={onClick}
    className={`inline-flex h-8 min-w-8 items-center justify-center rounded-lg px-1.5 text-xs transition-colors duration-150 ease-out ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover}`}
  >
    {children}
  </button>
);

const ChatMessage = React.memo(
  ({
    message,
    reasoning,
    messageId,
    isTyping,
    isUser,
    isError = false,
    isLast = false,
    isStreaming = false,
    canContinue = false,
    images,
    attachments,
    usage,
    onRegenerate,
    onContinue,
    onEdit,
    onDelete,
  }) => {
    const { isDark, classes } = useTheme();
    const { t } = useLanguage();
    const [copied, setCopied] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    const [editText, setEditText] = useState(message);
    const [reasoningExpanded, setReasoningExpanded] = useState(false);
    const [previewImage, setPreviewImage] = useState(null);
    // 手机没有 hover：点消息或长按才展开这一条的操作，避免每条都常驻三个图标
    const [actionsOpen, setActionsOpen] = useState(false);
    const editRef = useRef(null);
    const reasoningScrollRef = useRef(null);
    const rowRef = useRef(null);

    // 正文出现前的等待/思考计时：正文出现后保留本次思考最终耗时
    const waiting = isTyping && !message;
    const [elapsed, setElapsed] = useState(0);
    const [thinkSeconds, setThinkSeconds] = useState(0);
    useEffect(() => {
      if (!waiting) {
        setElapsed(0);
        return;
      }
      setThinkSeconds(0);
      const startedAt = Date.now();
      const timer = setInterval(() => {
        const sec = Math.floor((Date.now() - startedAt) / 1000);
        setElapsed(sec);
        setThinkSeconds(sec);
      }, 500);
      return () => clearInterval(timer);
    }, [waiting]);

    // 进入编辑态时聚焦并自适应高度
    useEffect(() => {
      if (isEditing && editRef.current) {
        const el = editRef.current;
        el.focus();
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }, [isEditing]);

    // 正式内容首次出现时自动折叠一次思考过程；流式后续 chunk 不重复折叠，避免打断用户手动展开阅读
    const hasMessage = Boolean(message);
    const prevHasMessageRef = useRef(hasMessage);
    useEffect(() => {
      if (!prevHasMessageRef.current && hasMessage) {
        setReasoningExpanded(false);
      }
      prevHasMessageRef.current = hasMessage;
    }, [hasMessage]);

    // 思考区展开后，流式更新时始终跟随到最新内容
    useEffect(() => {
      if (!reasoningExpanded) return;
      const el = reasoningScrollRef.current;
      if (!el) return;

      requestAnimationFrame(() => {
        el.scrollTop = el.scrollHeight;
      });
    }, [reasoningExpanded, reasoning]);

    useEffect(() => {
      if (!actionsOpen) return;
      const onPointer = (e) => {
        if (!rowRef.current?.contains(e.target)) setActionsOpen(false);
      };
      document.addEventListener('pointerdown', onPointer);
      return () => document.removeEventListener('pointerdown', onPointer);
    }, [actionsOpen]);

    const handleCopy = async () => {
      const ok = await copyText(message || reasoning || '');
      if (ok) {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } else {
        antdMessage.error(t('copyFailed'));
      }
    };

    const startEdit = () => {
      setEditText(message);
      setIsEditing(true);
    };

    const submitEdit = () => {
      const next = editText.trim();
      setIsEditing(false);
      if (next && next !== message) {
        onEdit?.(messageId, next);
      }
    };

    const containerClasses = `group message-row flex mb-6 min-w-0 ${isUser ? 'justify-end' : 'justify-start'}`;
    const contentContainerClasses = `relative flex min-w-0 flex-col ${
      isUser
        ? 'max-w-[85%] items-end sm:max-w-[72%]'
        : 'w-full items-stretch sm:max-w-[720px]'
    }`;
    const messageClasses = `
      min-w-0 max-w-full text-[15px] leading-7
      ${
        isUser
          ? `px-4 py-2.5 rounded-[20px] ${
              isDark ? 'bg-[#2a2a27] text-[#f4f3ef]' : 'bg-[#efeee9] text-[#181816]'
            }`
          : isError
          ? `px-4 py-2.5 rounded-2xl border ${
              isDark
                ? 'border-red-500/30 bg-red-500/10 text-red-200'
                : 'border-red-200 bg-red-50 text-red-700'
            }`
          : `w-full bg-transparent px-0 py-1 ${classes.bodyText}`
      }
    `;

    // 编辑态：气泡替换成编辑框
    if (isUser && isEditing) {
      return (
        <div className={containerClasses}>
          <div className="flex flex-col items-stretch w-[min(720px,85%)]">
            <div
              className={`rounded-[20px] border px-3.5 py-2.5 ${classes.border} ${
                isDark ? 'bg-[#2a2a27]' : 'bg-[#efeee9]'
              }`}
            >
              <textarea
                ref={editRef}
                value={editText}
                onChange={(e) => {
                  setEditText(e.target.value);
                  e.target.style.height = 'auto';
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 240)}px`;
                }}
                onKeyDown={(e) => {
                  // 输入法组字中的 Enter 只确认候选，不能当成保存并重发
                  if (shouldSubmitOnEnter(e)) {
                    e.preventDefault();
                    submitEdit();
                  }
                  if (e.key === 'Escape') setIsEditing(false);
                }}
                className={`w-full bg-transparent text-[15px] leading-7 outline-none resize-none ${classes.text} ${classes.focusRing}`}
              />
              <div className="flex justify-end gap-2 mt-2">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className={`min-h-9 rounded-[10px] px-3 text-xs font-medium transition-colors duration-150 ease-out ${classes.focusRing} ${classes.mutedText} ${classes.buttonHover}`}
                >
                  {t('cancel')}
                </button>
                <button
                  type="button"
                  onClick={submitEdit}
                  disabled={!editText.trim()}
                  className={`min-h-9 rounded-[10px] px-3 text-xs font-medium transition-colors duration-150 ease-out ${classes.focusRing} active:scale-[0.98] disabled:opacity-40 disabled:active:scale-100 ${classes.accentBtn}`}
                >
                  {t('saveResend')}
                </button>
              </div>
            </div>
          </div>
        </div>
      );
    }

    const isThinkingActive = isTyping && !message;
    const reasoningLabel = isThinkingActive
      ? t('thinking', { time: formatSeconds(elapsed, t) })
      : thinkSeconds > 0
        ? t('thoughtFor', { time: formatSeconds(thinkSeconds, t) })
        : t('thinkingProcess');

    return (
      <div
        ref={rowRef}
        className={containerClasses}
        onClick={(e) => {
          if (e.target.closest('button, a, input, textarea')) return;
          if (window.getSelection?.()?.toString()) return;
          if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
          setActionsOpen((open) => !open);
        }}
        onContextMenu={(e) => {
          if (e.target.closest('button, a, input, textarea')) return;
          if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
          e.preventDefault();
          setActionsOpen(true);
        }}
      >
        <div className={contentContainerClasses}>
          {/* 用户消息的附件：图片缩略与文件卡片展示在气泡上方 */}
          {isUser && images?.length > 0 && (
            <div className="flex flex-wrap justify-end gap-2 mb-2">
              {images.map((img, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setPreviewImage(img)}
                  className={`block rounded-xl overflow-hidden ${classes.focusRing}`}
                >
                  <img
                    src={img.dataUrl}
                    alt={img.name || `图片 ${i + 1}`}
                    loading="lazy"
                    decoding="async"
                    className={`max-h-48 max-w-[240px] rounded-xl object-cover border ${classes.border}`}
                  />
                </button>
              ))}
            </div>
          )}
          {isUser && attachments?.length > 0 && (
            <div className="flex flex-wrap justify-end gap-2 mb-2">
              {attachments.map((file, i) => (
                <div
                  key={i}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 max-w-[240px] ${classes.subtle} ${classes.hairline}`}
                >
                  <FileText size={15} strokeWidth={1.6} className={`shrink-0 ${classes.mutedText}`} />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium">{file.name}</div>
                    <div className={`text-xs tabular-nums ${classes.mutedText}`}>{formatFileSize(file.size)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className={messageClasses}>
            {isUser ? (
              <span className="message-text whitespace-pre-wrap break-words">{message}</span>
            ) : message || reasoning ? (
              <>
                {isError && (
                  <div className="flex items-center gap-2 mb-1.5 text-xs font-medium tracking-normal">
                    <AlertTriangle size={14} strokeWidth={1.6} />
                    <span>{t('errorOccurred')}</span>
                  </div>
                )}
                {reasoning && (
                  <div className="mb-3 space-y-2 text-xs leading-5 tabular-nums">
                    <button
                      type="button"
                      onClick={() => setReasoningExpanded((v) => !v)}
                      className={`inline-flex items-center gap-1.5 text-sm font-medium select-none transition-colors ${classes.mutedText} hover:${classes.text}`}
                    >
                      <span className={isThinkingActive ? 'thinking-shimmer' : ''}>
                        {reasoningLabel}
                      </span>
                      {isThinkingActive && elapsed >= 60 && (
                        <span className={`text-xs ${classes.tertiaryText}`}>{t('thinkingHint')}</span>
                      )}
                      <ChevronDown
                        size={14}
                        strokeWidth={1.6}
                        className={`transition-transform duration-150 ease-out ${reasoningExpanded ? 'rotate-180' : 'rotate-0'}`}
                      />
                    </button>

                    {reasoningExpanded && (
                      <div
                        ref={reasoningScrollRef}
                        className={`rounded-lg px-3.5 py-2.5 max-h-48 overflow-y-auto whitespace-pre-wrap break-words leading-relaxed ${classes.subtle} ${classes.mutedText}`}
                      >
                        {reasoning}
                      </div>
                    )}
                  </div>
                )}
                {message && <MarkdownRenderer content={message} isTyping={isTyping} />}
              </>
            ) : (
              isTyping && <LoadingIndicator elapsed={elapsed} t={t} />
            )}
          </div>
          {/* 操作栏：最后一条常驻。更早的消息桌面 hover 显示，手机点按/长按显示 */}
          {!isTyping && !(isStreaming && isLast) && (message || reasoning || images?.length > 0 || attachments?.length > 0) && (
            <div
              className={`flex items-center gap-0.5 transition-opacity duration-150 ease-out ${
                isLast
                  ? `mt-1.5 opacity-100 ${isUser ? '' : '-ml-1.5'}`
                  : `absolute z-10 top-[calc(100%-0.25rem)] ${isUser ? 'right-0' : 'left-0 -ml-1.5'} ${
                      actionsOpen
                        ? 'pointer-events-auto opacity-100'
                        : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100'
                    }`
              }`}
            >
              <ActionButton title={t('copy')} onClick={handleCopy} classes={classes}>
                {copied ? <Check size={15} strokeWidth={1.6} /> : <Copy size={15} strokeWidth={1.6} />}
              </ActionButton>
              {isUser && !isStreaming && onEdit && (
                <ActionButton title={t('editResend')} onClick={startEdit} classes={classes}>
                  <Pencil size={15} strokeWidth={1.6} />
                </ActionButton>
              )}
              {!isUser && isLast && onRegenerate && (
                <ActionButton title={t('regenerate')} onClick={onRegenerate} classes={classes}>
                  <RefreshCw size={15} strokeWidth={1.6} />
                </ActionButton>
              )}
              {!isUser && isLast && canContinue && onContinue && (
                <ActionButton title={t('continueGen')} onClick={onContinue} classes={classes}>
                  <StepForward size={15} strokeWidth={1.6} />
                  <span className="ml-1">{t('continueGen')}</span>
                </ActionButton>
              )}
              {onDelete && !isStreaming && (
                <Popconfirm
                  title={t('deleteMsgConfirm')}
                  okText={t('delete')}
                  cancelText={t('cancel')}
                  onConfirm={() => onDelete(messageId)}
                >
                  <button
                    type="button"
                    title={t('deleteMsg')}
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors duration-150 ease-out ${classes.focusRing} ${
                      isDark
                        ? 'text-[#a3a19a] hover:text-red-400 hover:bg-[#252522]'
                        : 'text-[#63615b] hover:text-red-600 hover:bg-[#eae8e2]'
                    }`}
                  >
                    <Trash2 size={15} strokeWidth={1.6} />
                  </button>
                </Popconfirm>
              )}
              {!isUser && !isError && usage && (
                <span
                  title={t('usageTokensDetail', {
                    prompt: usage.promptTokens || 0,
                    completion: usage.completionTokens || 0,
                    total: usage.totalTokens || 0,
                  })}
                  className={`ml-auto pl-3 text-xs font-mono tabular-nums select-none whitespace-nowrap ${classes.tertiaryText}`}
                >
                  {usage.estimated ? t('usageEstimatedPrefix') : ''}
                  {usage.promptTokens || usage.completionTokens
                    ? `${usage.promptTokens || 0} / ${usage.completionTokens || 0} tok`
                    : `${usage.totalTokens || 0} tok`}
                  {typeof usage.durationMs === 'number'
                    ? ` · ${(usage.durationMs / 1000).toFixed(1)}s`
                    : ''}
                </span>
              )}
            </div>
          )}
        </div>
        <Modal
          open={Boolean(previewImage)}
          onCancel={() => setPreviewImage(null)}
          footer={null}
          centered
          width="auto"
          className={isDark ? 'settings-modal settings-modal-dark' : 'settings-modal settings-modal-light'}
          wrapClassName={isDark ? 'settings-modal-wrap settings-modal-wrap-dark' : 'settings-modal-wrap'}
          title={previewImage?.name || null}
        >
          {previewImage && (
            <img
              src={previewImage.dataUrl}
              alt={previewImage.name || ''}
              className="max-h-[80vh] max-w-[85vw] rounded-xl object-contain mx-auto my-2"
            />
          )}
        </Modal>
      </div>
    );
  }
);

ChatMessage.displayName = 'ChatMessage';

export default ChatMessage;
