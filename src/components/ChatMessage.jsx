import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Popconfirm, Modal, message as antdMessage } from 'antd';
import { useTheme } from '../contexts/ThemeContext';
import { ArtifactContext } from '../contexts/ArtifactContext';
import {
  Copy,
  Check,
  RefreshCw,
  Pencil,
  StepForward,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  Trash2,
  FileText,
  WifiOff,
  Unplug,
  Clock,
  KeyRound,
  Wallet,
  Gauge,
  SearchX,
  Scissors,
  ShieldAlert,
  CircleSlash,
  HardDrive,
  AlertTriangle,
  ServerCrash,
  FileWarning,
  Plus,
  Minimize2,
  X,
} from 'lucide-react';
import MarkdownRenderer from './MarkdownRenderer';
import { ModelPickerPanel } from './ModelSelector';
import { formatFileSize } from '../utils/attachments';
import { shouldSubmitOnEnter } from '../utils/ime';
import { copyText } from '../utils/clipboard';
import { classifyError } from '../utils/errorDisplay';
import { useLanguage } from '../hooks';
import { useLlmConfig, resolveProviderName, resolveCurrentModel } from '../store/llmConfig';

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

const ERROR_ICON_BY_CATEGORY = {
  offline: WifiOff,
  network: Unplug,
  timeout: Clock,
  auth: KeyRound,
  quota: Wallet,
  rateLimit: Gauge,
  modelNotFound: SearchX,
  contextLength: Scissors,
  payloadTooLarge: FileWarning,
  contentFilter: ShieldAlert,
  emptyResponse: CircleSlash,
  server: ServerCrash,
  storage: HardDrive,
};

const getErrorToneStyles = (tone, isDark) => {
  if (tone === 'amber') {
    return isDark
      ? {
          card: 'bg-[#2a251c] border-[#4f422b]',
          icon: 'text-[#e2be76]',
          title: 'text-[#f6e6c3]',
          badge: 'bg-[#e2be76]/15 text-[#e9ca8d] border-[#e2be76]/25',
          detail: 'bg-[#201c15] text-[#cfc2a7]',
        }
      : {
          card: 'bg-[#fbf7ee] border-[#e7dac0]',
          icon: 'text-[#956817]',
          title: 'text-[#4d3712]',
          badge: 'bg-[#956817]/10 text-[#7d5610] border-[#956817]/20',
          detail: 'bg-[#f4ecdc] text-[#5f4a27]',
        };
  }
  if (tone === 'slate') {
    return isDark
      ? {
          card: 'bg-[#222427] border-[#393f47]',
          icon: 'text-[#9fb3c8]',
          title: 'text-[#e2e8f0]',
          badge: 'bg-[#9fb3c8]/15 text-[#b6c6d6] border-[#9fb3c8]/25',
          detail: 'bg-[#181a1d] text-[#adb8c4]',
        }
      : {
          card: 'bg-[#f3f5f7] border-[#d6dce2]',
          icon: 'text-[#465b70]',
          title: 'text-[#1f2e3d]',
          badge: 'bg-[#465b70]/10 text-[#384b5d] border-[#465b70]/20',
          detail: 'bg-[#e9edf1] text-[#3d4d5c]',
        };
  }
  return isDark
    ? {
        card: 'bg-[#2f2624] border-[#4a3935]',
        icon: 'text-[#e0a292]',
        title: 'text-[#f6dfd8]',
        badge: 'bg-[#e0a292]/15 text-[#e9b6a8] border-[#e0a292]/25',
        detail: 'bg-[#221c1a] text-[#c7b9b5]',
      }
    : {
        card: 'bg-[#faf3f1] border-[#e8d5cf]',
        icon: 'text-[#9a4d3c]',
        title: 'text-[#4f261c]',
        badge: 'bg-[#9a4d3c]/10 text-[#863f30] border-[#9a4d3c]/20',
        detail: 'bg-[#f4ebe8] text-[#5e443d]',
      };
};

const USER_COLLAPSE_CHARS = 700;
const USER_COLLAPSE_LINES = 12;

// 操作栏里的小图标按钮
const ActionButton = ({ title, onClick, disabled = false, classes, children }) => (
  <button
    type="button"
    title={title}
    aria-label={title}
    disabled={disabled}
    onClick={onClick}
    className={`inline-flex h-8 min-w-8 max-sm:h-9 max-sm:min-w-9 items-center justify-center rounded-[8px] px-1.5 text-xs transition-colors duration-150 ease-out disabled:opacity-35 disabled:cursor-not-allowed ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover}`}
  >
    {children}
  </button>
);

const ChatMessage = React.memo(
  ({
    message,
    reasoning,
    thinkingMs,
    model,
    showModelLabel = false,
    errorMessage,
    messageId,
    isTyping,
    isUser,
    isError = false,
    isLast = false,
    isStreaming = false,
    canContinue = false,
    canCompress = false,
    isCompressing = false,
    onCompressAndRetry,
    images,
    attachments,
    usage,
    versionCount = 1,
    activeVersionIndex = 0,
    onSelectVersion,
    onBranch,
    onRegenerate,
    onContinue,
    onEdit,
    onDelete,
    onOpenSettings,
    onNewChat,
    activeArtifactId = null,
    onOpenArtifact = null,
  }) => {
    const { isDark, classes } = useTheme();
    const { t } = useLanguage();
    const llmConfig = useLlmConfig();
    const [copied, setCopied] = useState(false);
    const [errorDetailCopied, setErrorDetailCopied] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    const [editText, setEditText] = useState(message);
    const [reasoningExpanded, setReasoningExpanded] = useState(false);
    const [errorDetailOpen, setErrorDetailOpen] = useState(false);
    const [previewImage, setPreviewImage] = useState(null);
    const [userExpanded, setUserExpanded] = useState(false);
    const [switchModelOpen, setSwitchModelOpen] = useState(false);
    const [errorSwitchOpen, setErrorSwitchOpen] = useState(false);
    // 手机没有 hover：点消息或长按才展开这一条的操作，避免每条都常驻三个图标
    const [actionsOpen, setActionsOpen] = useState(false);
    const editRef = useRef(null);
    const reasoningScrollRef = useRef(null);
    const rowRef = useRef(null);
    const switchModelRef = useRef(null);
    const errorSwitchRef = useRef(null);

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

    useEffect(() => {
      setErrorDetailOpen(false);
    }, [messageId, errorMessage]);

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

    useEffect(() => {
      if (!switchModelOpen) return undefined;
      const onPointer = (e) => {
        if (!switchModelRef.current?.contains(e.target)) setSwitchModelOpen(false);
      };
      const onKeyDown = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setSwitchModelOpen(false);
        }
      };
      document.addEventListener('pointerdown', onPointer);
      document.addEventListener('keydown', onKeyDown);
      return () => {
        document.removeEventListener('pointerdown', onPointer);
        document.removeEventListener('keydown', onKeyDown);
      };
    }, [switchModelOpen]);

    useEffect(() => {
      if (!errorSwitchOpen) return undefined;
      const onPointer = (e) => {
        if (!errorSwitchRef.current?.contains(e.target)) setErrorSwitchOpen(false);
      };
      const onKeyDown = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setErrorSwitchOpen(false);
        }
      };
      document.addEventListener('pointerdown', onPointer);
      document.addEventListener('keydown', onKeyDown);
      return () => {
        document.removeEventListener('pointerdown', onPointer);
        document.removeEventListener('keydown', onKeyDown);
      };
    }, [errorSwitchOpen]);

    const handleCopy = async () => {
      const ok = await copyText(message || errorMessage || reasoning || '');
      if (ok) {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } else {
        antdMessage.error(t('copyFailed'));
      }
    };

    const handleCopyErrorDetail = async (detail) => {
      const ok = await copyText(detail);
      if (ok) {
        setErrorDetailCopied(true);
        antdMessage.success(t('errorDetailCopied'));
        setTimeout(() => setErrorDetailCopied(false), 2000);
      } else {
        antdMessage.error(t('copyFailed'));
      }
    };

    const startEdit = () => {
      setEditText(message);
      setIsEditing(true);
    };

    const submitEdit = () => {
      if (isCompressing || isStreaming) return;
      const next = editText.trim();
      setIsEditing(false);
      if (next && next !== message) {
        onEdit?.(messageId, next);
      }
    };

    const artifactCtxValue = useMemo(
      () => ({
        activeArtifactId,
        openArtifact: onOpenArtifact,
        messageId,
        isTypingMessage: isTyping,
      }),
      [activeArtifactId, onOpenArtifact, messageId, isTyping]
    );

    const isSheetOpen = switchModelOpen || errorSwitchOpen;
    const inlineActions = isLast || versionCount > 1;
    const spacing = inlineActions || isEditing ? 'mb-4' : isUser ? 'pb-6' : 'pb-8';
    const containerClasses = `group ${isSheetOpen ? '' : 'message-row'} flex min-w-0 ${spacing} ${isUser ? 'justify-end' : 'justify-start'}`;
    const contentContainerClasses = `relative flex min-w-0 flex-col ${
      isUser
        ? 'max-w-[85%] items-end sm:max-w-[72%]'
        : 'w-full items-stretch sm:max-w-[720px]'
    }`;
    const messageClasses = `
      min-w-0 max-w-full text-[15px] leading-7
      ${
        isUser
          ? `px-4 py-2.5 rounded-[16px] rounded-br-[4px] ${
              isDark ? 'bg-[#272521] text-[#f3efe7]' : 'bg-[#e9e3d8] text-[#1f1d1a]'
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
              className={`rounded-[16px] border px-3.5 py-2.5 ${classes.border} ${
                isDark ? 'bg-[#272521]' : 'bg-[#e9e3d8]'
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
                className={`w-full bg-transparent text-[16px] sm:text-[15px] leading-7 outline-none resize-none ${classes.text} ${classes.focusRing}`}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 mt-2">
                {!isLast ? (
                  <span className={`text-xs ${classes.tertiaryText}`}>{t('editReplacesBelow')}</span>
                ) : (
                  <span />
                )}
                <div className="flex justify-end gap-2">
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
                    disabled={isCompressing || isStreaming || !editText.trim()}
                    className={`min-h-9 rounded-[10px] px-3 text-xs font-medium transition-colors duration-150 ease-out ${classes.focusRing} active:scale-[0.98] disabled:opacity-40 disabled:active:scale-100 ${classes.accentBtn}`}
                  >
                    {t('saveResend')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      );
    }

    const isThinkingActive = isTyping && !message;
    const persistedThinkSeconds =
      typeof thinkingMs === 'number' && thinkingMs > 0 ? Math.round(thinkingMs / 1000) : 0;
    const finalThinkSeconds = thinkSeconds > 0 ? thinkSeconds : persistedThinkSeconds;
    const reasoningLabel = isThinkingActive
      ? t('thinking', { time: formatSeconds(elapsed, t) })
      : finalThinkSeconds > 0
        ? t('thoughtFor', { time: formatSeconds(finalThinkSeconds, t) })
        : t('thinkingProcess');

    const isLongUserMessage =
      isUser &&
      Boolean(message) &&
      (message.length > USER_COLLAPSE_CHARS || message.split('\n').length > USER_COLLAPSE_LINES);
    const tokPerSec =
      usage && typeof usage.durationMs === 'number' && usage.durationMs >= 200 && usage.completionTokens > 0
        ? Math.round(usage.completionTokens / (usage.durationMs / 1000))
        : null;
    const providerName = resolveProviderName();
    const activeModelFallback = model || resolveCurrentModel();
    const showActionBar =
      !isTyping &&
      !(isStreaming && isLast) &&
      (message || reasoning || errorMessage || images?.length > 0 || attachments?.length > 0);

    const hasSeparateError = isError && Boolean(errorMessage);
    const bodyMarkdown = hasSeparateError ? message : isError ? '' : message;
    const rawError = isError ? errorMessage || message : '';
    const errorInfo = rawError ? classifyError(rawError, t) : null;
    const ErrorIcon = errorInfo ? ERROR_ICON_BY_CATEGORY[errorInfo.category] || AlertTriangle : null;
    const errorTone = errorInfo ? getErrorToneStyles(errorInfo.tone, isDark) : null;

    return (
      <div
        ref={rowRef}
        className={containerClasses}
        data-actions-open={actionsOpen || undefined}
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
                    alt={img.name || t('imageAltIndex', { n: i + 1 })}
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
              <div className="flex flex-col items-start">
                <span
                  className={`message-text whitespace-pre-wrap break-words ${
                    isLongUserMessage && !userExpanded ? 'line-clamp-[10]' : ''
                  }`}
                >
                  {message}
                </span>
                {isLongUserMessage && (
                  <button
                    type="button"
                    onClick={() => setUserExpanded((v) => !v)}
                    className={`mt-1.5 inline-flex items-center gap-1 text-xs font-medium underline underline-offset-4 transition-colors ${classes.mutedText} ${
                      isDark ? 'hover:text-[#f3efe7]' : 'hover:text-[#1f1d1a]'
                    } ${classes.focusRing}`}
                  >
                    <span>{userExpanded ? t('showLess') : t('showMore')}</span>
                  </button>
                )}
              </div>
            ) : message || reasoning || errorMessage ? (
              <>
                {showModelLabel && model && (
                  <div className={`mb-1.5 flex items-center gap-1.5 font-mono text-[11px] leading-none select-none ${classes.tertiaryText}`}>
                    <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${classes.accentDot}`} aria-hidden="true" />
                    <span className="truncate">{model}</span>
                  </div>
                )}
                {reasoning && (
                  <div className="mb-3 space-y-2 text-xs leading-5 tabular-nums">
                    <button
                      type="button"
                      onClick={() => setReasoningExpanded((v) => !v)}
                      className={`inline-flex items-center gap-1.5 text-sm font-medium select-none transition-colors ${classes.mutedText} ${
                        isDark ? 'hover:text-[#f3efe7]' : 'hover:text-[#1f1d1a]'
                      }`}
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
                {bodyMarkdown && (
                  <ArtifactContext.Provider value={artifactCtxValue}>
                    <MarkdownRenderer content={bodyMarkdown} isTyping={isTyping} />
                  </ArtifactContext.Provider>
                )}
                {errorInfo && errorTone && (
                  <div
                    role="alert"
                    className={`${bodyMarkdown ? 'mt-3' : ''} rounded-xl border px-4 py-3 space-y-2.5 ${errorTone.card}`}
                  >
                    <div className="flex items-start gap-2.5">
                      {ErrorIcon && (
                        <ErrorIcon
                          size={16}
                          strokeWidth={1.7}
                          className={`mt-0.5 shrink-0 ${errorTone.icon}`}
                          aria-hidden="true"
                        />
                      )}
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`text-sm font-medium leading-6 ${errorTone.title}`}>
                            {errorInfo.title}
                          </span>
                          {errorInfo.codeBadge && (
                            <span
                              className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-medium leading-none tabular-nums ${errorTone.badge}`}
                            >
                              {errorInfo.codeBadge}
                            </span>
                          )}
                        </div>
                        {errorInfo.suggestion && (
                          <div className={`text-xs leading-5 ${classes.mutedText}`}>
                            {errorInfo.suggestion}
                          </div>
                        )}
                        {bodyMarkdown && (
                          <div className={`text-xs leading-5 ${classes.tertiaryText}`}>
                            {t('partialContentKept')}
                          </div>
                        )}
                      </div>
                    </div>

                    {!isTyping && (
                      <div className="flex flex-wrap items-center gap-2 pl-6 text-xs">
                        {errorInfo.primaryAction === 'retry' && isLast && !isCompressing && onRegenerate && (
                          <button
                            type="button"
                            onClick={() => onRegenerate()}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors duration-150 ${classes.accentBtn} ${classes.focusRing}`}
                          >
                            <RefreshCw size={13} strokeWidth={1.6} />
                            <span>{t('retry')}</span>
                          </button>
                        )}
                        {errorInfo.primaryAction === 'settings' && onOpenSettings && (
                          <button
                            type="button"
                            onClick={onOpenSettings}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors duration-150 ${classes.accentBtn} ${classes.focusRing}`}
                          >
                            <KeyRound size={13} strokeWidth={1.6} />
                            <span>{t('openModelSettings')}</span>
                          </button>
                        )}
                        {errorInfo.primaryAction === 'new_chat' && canCompress && isLast && onCompressAndRetry && (
                          <button
                            type="button"
                            disabled={isCompressing}
                            onClick={onCompressAndRetry}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors duration-150 disabled:opacity-50 ${classes.accentBtn} ${classes.focusRing}`}
                          >
                            <Minimize2 size={13} strokeWidth={1.6} />
                            <span>{isCompressing ? t('compressing') : t('compressAndRetry')}</span>
                          </button>
                        )}
                        {errorInfo.primaryAction === 'new_chat' && onNewChat && (
                          <button
                            type="button"
                            onClick={onNewChat}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors duration-150 ${
                              canCompress && isLast && onCompressAndRetry
                                ? `border ${classes.border} ${classes.text} ${classes.buttonHover}`
                                : classes.accentBtn
                            } ${classes.focusRing}`}
                          >
                            <Plus size={13} strokeWidth={1.6} />
                            <span>{t('newChat')}</span>
                          </button>
                        )}

                        {errorInfo.showSwitchModel && isLast && !isCompressing && onRegenerate && (
                          <div className="relative" ref={errorSwitchRef}>
                            <button
                              type="button"
                              aria-expanded={errorSwitchOpen}
                              onClick={() => setErrorSwitchOpen((v) => !v)}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-medium transition-colors duration-150 ${classes.border} ${classes.text} ${classes.buttonHover} ${classes.focusRing}`}
                            >
                              <span>{t('switchModelRetry')}</span>
                              <ChevronDown
                                size={12}
                                strokeWidth={1.7}
                                className={`transition-transform duration-150 ${errorSwitchOpen ? 'rotate-180' : ''}`}
                              />
                            </button>
                            {errorSwitchOpen && (
                              <>
                                <div
                                  aria-hidden="true"
                                  onClick={() => setErrorSwitchOpen(false)}
                                  className={`fixed inset-0 z-40 sm:hidden ${
                                    isDark ? 'bg-black/60' : 'bg-[#1f1d1a]/30'
                                  }`}
                                />
                                <div
                                  className={`fixed inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] sm:inset-x-auto sm:bottom-full sm:left-0 sm:mb-2 sm:absolute z-50 sm:z-30 sm:w-[276px] max-h-[60dvh] flex flex-col overflow-hidden rounded-[14px] ${classes.menu} ${classes.text}`}
                                >
                                  <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-1">
                                    <span className={`text-xs font-medium ${classes.tertiaryText}`}>
                                      {t('retryWithModel')}
                                    </span>
                                    <button
                                      type="button"
                                      aria-label={t('close')}
                                      onClick={() => setErrorSwitchOpen(false)}
                                      className={`sm:hidden -mr-1.5 inline-flex h-10 w-10 items-center justify-center rounded-[8px] transition-colors ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
                                    >
                                      <X size={16} strokeWidth={1.7} />
                                    </button>
                                  </div>
                                  <ModelPickerPanel
                                    compact
                                    providerName={providerName}
                                    config={llmConfig}
                                    currentModel={activeModelFallback}
                                    onSelect={(nextModel) => {
                                      setErrorSwitchOpen(false);
                                      onRegenerate({ model: nextModel });
                                    }}
                                    onProfileSelect={(profileId, nextModel) => {
                                      setErrorSwitchOpen(false);
                                      onRegenerate({ model: nextModel, profileId });
                                    }}
                                    onClose={() => setErrorSwitchOpen(false)}
                                  />
                                </div>
                              </>
                            )}
                          </div>
                        )}

                        {isLast && !isCompressing && canContinue && bodyMarkdown && onContinue && (
                          <button
                            type="button"
                            onClick={onContinue}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium transition-colors duration-150 ${classes.border} ${classes.text} ${classes.buttonHover} ${classes.focusRing}`}
                          >
                            <StepForward size={13} strokeWidth={1.6} />
                            <span>{t('continueGen')}</span>
                          </button>
                        )}

                        {errorInfo.primaryAction !== 'retry' && isLast && !isCompressing && onRegenerate && (
                          <button
                            type="button"
                            onClick={() => onRegenerate()}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 transition-colors duration-150 ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
                          >
                            <RefreshCw size={13} strokeWidth={1.6} />
                            <span>{t('retry')}</span>
                          </button>
                        )}

                        {errorInfo.showSettings && errorInfo.primaryAction !== 'settings' && onOpenSettings && (
                          <button
                            type="button"
                            onClick={onOpenSettings}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 transition-colors duration-150 ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
                          >
                            <span>{t('openModelSettings')}</span>
                          </button>
                        )}

                        {errorInfo.detail && (
                          <button
                            type="button"
                            onClick={() => setErrorDetailOpen((v) => !v)}
                            aria-expanded={errorDetailOpen}
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 transition-colors duration-150 ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
                          >
                            <span>{t('viewErrorDetail')}</span>
                            <ChevronDown
                              size={13}
                              strokeWidth={1.6}
                              className={`transition-transform duration-150 ease-out ${errorDetailOpen ? 'rotate-180' : 'rotate-0'}`}
                            />
                          </button>
                        )}
                      </div>
                    )}

                    {errorInfo.detail && errorDetailOpen && (
                      <div
                        className={`ml-6 rounded-lg px-3 py-2.5 text-xs font-mono leading-5 space-y-2 ${errorTone.detail}`}
                      >
                        <div className="whitespace-pre-wrap break-all">{errorInfo.detail}</div>
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => handleCopyErrorDetail(errorInfo.detail)}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-sans text-xs transition-colors ${classes.buttonHover} ${classes.focusRing}`}
                          >
                            {errorDetailCopied ? <Check size={12} strokeWidth={1.6} /> : <Copy size={12} strokeWidth={1.6} />}
                            <span>{t('copyErrorDetail')}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              isTyping && <LoadingIndicator elapsed={elapsed} t={t} />
            )}
          </div>
          {/* 末条和版本导航常驻。历史操作栏在行间距中展开，不改变正文或相邻消息的位置。 */}
          {showActionBar && (
            <div
              inert={isCompressing ? '' : undefined}
              className={`flex items-center gap-0.5 transition-opacity duration-150 ease-out ${
                inlineActions
                  ? 'mt-1 min-h-8 flex-wrap'
                  : `history-actions absolute top-full flex-nowrap max-sm:[&>button]:size-10 ${
                      isUser ? 'right-0 w-max h-6 sm:[&>button]:h-6' : 'inset-x-0 h-8'
                    }`
              } ${isUser ? 'justify-end' : '-ml-1.5 justify-start'} ${isCompressing ? 'invisible' : ''}`}
            >
              {!isUser && versionCount > 1 && onSelectVersion && (
                <div className={`mr-1 inline-flex items-center gap-0.5 text-xs font-mono tabular-nums select-none ${classes.mutedText}`}>
                  <button
                    type="button"
                    aria-label={t('prevVersion')}
                    title={t('prevVersion')}
                    disabled={isStreaming || activeVersionIndex <= 0}
                    onClick={() => onSelectVersion(messageId, activeVersionIndex - 1)}
                    className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${classes.buttonHover} ${classes.focusRing}`}
                  >
                    <ChevronLeft size={14} strokeWidth={1.7} />
                  </button>
                  <span className="px-0.5 min-w-[30px] text-center">
                    {activeVersionIndex + 1}/{versionCount}
                  </span>
                  <button
                    type="button"
                    aria-label={t('nextVersion')}
                    title={t('nextVersion')}
                    disabled={isStreaming || activeVersionIndex >= versionCount - 1}
                    onClick={() => onSelectVersion(messageId, activeVersionIndex + 1)}
                    className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${classes.buttonHover} ${classes.focusRing}`}
                  >
                    <ChevronRight size={14} strokeWidth={1.7} />
                  </button>
                </div>
              )}
              <ActionButton title={t('copy')} onClick={handleCopy} classes={classes}>
                {copied ? <Check size={15} strokeWidth={1.6} /> : <Copy size={15} strokeWidth={1.6} />}
              </ActionButton>
              {isUser && !isStreaming && onEdit && (
                <ActionButton title={t('editResend')} onClick={startEdit} classes={classes}>
                  <Pencil size={15} strokeWidth={1.6} />
                </ActionButton>
              )}
              {!isUser && !isError && isLast && onRegenerate && (
                <div className="relative inline-flex items-center" ref={switchModelRef}>
                  <ActionButton
                    title={t('regenerate')}
                    onClick={() => onRegenerate()}
                    classes={classes}
                  >
                    <RefreshCw size={15} strokeWidth={1.6} />
                  </ActionButton>
                  <button
                    type="button"
                    title={t('retryWithModel')}
                    aria-label={t('retryWithModel')}
                    aria-expanded={switchModelOpen}
                    onClick={() => setSwitchModelOpen((v) => !v)}
                    className={`-ml-0.5 max-sm:ml-0 inline-flex h-8 w-6 max-sm:h-10 max-sm:w-10 items-center justify-center rounded-[8px] transition-colors duration-150 ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover}`}
                  >
                    <ChevronDown
                      size={13}
                      strokeWidth={1.7}
                      className={`transition-transform duration-150 ${switchModelOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                  {switchModelOpen && (
                    <>
                      <div
                        aria-hidden="true"
                        onClick={() => setSwitchModelOpen(false)}
                        className={`fixed inset-0 z-40 sm:hidden ${
                          isDark ? 'bg-black/60' : 'bg-[#1f1d1a]/30'
                        }`}
                      />
                      <div
                        className={`fixed inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] sm:inset-x-auto sm:bottom-full sm:left-0 sm:mb-2 sm:absolute z-50 sm:z-30 sm:w-[276px] max-h-[60dvh] flex flex-col overflow-hidden rounded-[14px] ${classes.menu} ${classes.text}`}
                      >
                        <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-1">
                          <span className={`text-xs font-medium ${classes.tertiaryText}`}>
                            {t('retryWithModel')}
                          </span>
                          <button
                            type="button"
                            aria-label={t('close')}
                            onClick={() => setSwitchModelOpen(false)}
                            className={`sm:hidden -mr-1.5 inline-flex h-10 w-10 items-center justify-center rounded-[8px] transition-colors ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
                          >
                            <X size={16} strokeWidth={1.7} />
                          </button>
                        </div>
                        <ModelPickerPanel
                          compact
                          providerName={providerName}
                          config={llmConfig}
                          currentModel={activeModelFallback}
                          onSelect={(nextModel) => {
                            setSwitchModelOpen(false);
                            onRegenerate({ model: nextModel });
                          }}
                          onProfileSelect={(profileId, nextModel) => {
                            setSwitchModelOpen(false);
                            onRegenerate({ model: nextModel, profileId });
                          }}
                          onClose={() => setSwitchModelOpen(false)}
                        />
                      </div>
                    </>
                  )}
                </div>
              )}
              {!isUser && !isError && isLast && canContinue && onContinue && (
                <ActionButton title={t('continueGen')} onClick={onContinue} classes={classes}>
                  <StepForward size={15} strokeWidth={1.6} />
                  <span className="ml-1">{t('continueGen')}</span>
                </ActionButton>
              )}
              {!isUser && !isError && !isStreaming && onBranch && (
                <ActionButton
                  title={t('branchInNewChat')}
                  onClick={() => onBranch(messageId)}
                  classes={classes}
                >
                  <GitBranch size={15} strokeWidth={1.6} />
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
                    aria-label={t('deleteMsg')}
                    className={`inline-flex h-8 w-8 max-sm:h-9 max-sm:w-9 items-center justify-center rounded-[8px] transition-colors duration-150 ease-out ${classes.focusRing} ${
                      isDark
                        ? 'text-[#aba59a] hover:text-[#e58f82] hover:bg-[#22201d]'
                        : 'text-[#59544c] hover:text-[#9e3528] hover:bg-[#e5dfd3]'
                    }`}
                  >
                    <Trash2 size={15} strokeWidth={1.6} />
                  </button>
                </Popconfirm>
              )}
              {!isUser && !isError && (usage || model) && (
                <span
                  title={
                    usage
                      ? [
                          model,
                          `${usage.estimated ? t('usageEstimatedPrefix') : ''}${t('usageTokensDetail', {
                            prompt: usage.promptTokens || 0,
                            completion: usage.completionTokens || 0,
                            total: usage.totalTokens || 0,
                          })}`,
                          typeof usage.durationMs === 'number'
                            ? `${(usage.durationMs / 1000).toFixed(1)}s`
                            : '',
                          tokPerSec ? `${tokPerSec} tok/s` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : model
                  }
                  className={`pl-1.5 pr-1 sm:ml-auto sm:pl-3 sm:pr-0 flex items-center gap-1.5 min-w-0 max-w-full text-xs font-mono tabular-nums select-none whitespace-nowrap ${classes.tertiaryText}`}
                >
                  {model && (
                    <span className="truncate max-w-[160px] sm:max-w-[220px]">
                      {model}
                    </span>
                  )}
                  {model && typeof usage?.durationMs === 'number' && <span aria-hidden="true">·</span>}
                  {typeof usage?.durationMs === 'number' && (
                    <span>{(usage.durationMs / 1000).toFixed(1)}s</span>
                  )}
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
