import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useTheme, type ThemeClasses } from '../contexts/ThemeContext';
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
  ChevronUp,
  ArrowLeftRight,
  type LucideIcon,
} from 'lucide-react';
import MarkdownRenderer from './MarkdownRenderer';
import OverflowMenu, { type OverflowAction } from './OverflowMenu';
import { ModelPickerPanel } from './ModelSelector';
import { ConfirmDialog, Dialog } from './ui';
import { formatFileSize } from '../utils/attachments';
import { shouldSubmitOnEnter } from '../utils/ime';
import { copyText } from '../utils/clipboard';
import { classifyError } from '../utils/errorDisplay';
import { toast } from '../utils/toast';
import { useLanguage } from '../hooks';
import { useLlmConfig, resolveProviderName, resolveCurrentModel } from '../store/llmConfig';
import type { ArtifactItem, FileAttachment, ImageAttachment, TokenUsage } from '../types';
import type { RegenerateOptions } from '../hooks/useChat';

const SLOW_HINT_SECONDS = 8;

const LoadingIndicator = ({ elapsed, t }: { elapsed: number; t: (key: string, opts?: Record<string, unknown>) => string }) => (
  <div data-elapsed={elapsed} className="py-1 text-sm">
    <span className="thinking-shimmer font-medium">
      {elapsed >= SLOW_HINT_SECONDS ? t('slowResponse', { s: elapsed }) : t('thinkingStart')}
    </span>
  </div>
);

const formatSeconds = (s: number, t: (key: string, opts?: Record<string, unknown>) => string): string =>
  s >= 60 ? t('timeMinSec', { m: Math.floor(s / 60), s: s % 60 }) : t('timeSec', { s });

const ERROR_ICON_BY_CATEGORY: Record<string, LucideIcon> = {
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

const getErrorToneStyles = (tone: string | undefined, isDark: boolean) => {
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

const ActionButton = ({
  title,
  onClick,
  disabled = false,
  classes,
  children,
}: {
  title: string;
  onClick: () => void;
  disabled?: boolean;
  classes: ThemeClasses;
  children: React.ReactNode;
}) => (
  <button
    type="button"
    title={title}
    aria-label={title}
    disabled={disabled}
    onClick={onClick}
    className={`inline-flex h-8 min-w-8 max-sm:h-10 max-sm:min-w-10 items-center justify-center rounded-[8px] px-1.5 text-xs transition-colors duration-150 ease-out disabled:opacity-35 disabled:cursor-not-allowed ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover}`}
  >
    {children}
  </button>
);

export interface ChatMessageProps {
  message: string;
  reasoning?: string;
  thinkingMs?: number | null;
  model?: string;
  showModelLabel?: boolean;
  errorMessage?: string;
  messageId: string;
  isTyping: boolean;
  isUser: boolean;
  isError?: boolean;
  isLast?: boolean;
  isStreaming?: boolean;
  canContinue?: boolean;
  canCompress?: boolean;
  isCompressing?: boolean;
  onCompressAndRetry?: () => void;
  images?: ImageAttachment[];
  attachments?: FileAttachment[];
  usage?: TokenUsage | null;
  versionCount?: number;
  activeVersionIndex?: number;
  onSelectVersion?: (messageId: string, index: number) => void;
  onBranch?: (messageId: string) => void;
  onRegenerate?: (options?: RegenerateOptions) => void;
  onContinue?: () => void;
  onEdit?: (messageId: string, text: string) => void;
  onDelete?: (messageId: string) => void;
  onOpenSettings?: () => void;
  onNewChat?: () => void;
  activeArtifactId?: string | null;
  onOpenArtifact?: ((artifact: ArtifactItem) => void) | null;
}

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
  }: ChatMessageProps) => {
    const { isDark, classes } = useTheme();
    const { t } = useLanguage();
    const llmConfig = useLlmConfig();
    const [copied, setCopied] = useState(false);
    const [errorDetailCopied, setErrorDetailCopied] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    const [editText, setEditText] = useState(message);
    const [reasoningExpanded, setReasoningExpanded] = useState(false);
    const [errorDetailOpen, setErrorDetailOpen] = useState(false);
    const [previewImage, setPreviewImage] = useState<ImageAttachment | null>(null);
    const [userExpanded, setUserExpanded] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const [dialog, setDialog] = useState<'model' | 'delete' | null>(null);
    const [actionsOpen, setActionsOpen] = useState(false);
    const editRef = useRef<HTMLTextAreaElement | null>(null);
    const reasoningScrollRef = useRef<HTMLDivElement | null>(null);
    const rowRef = useRef<HTMLDivElement | null>(null);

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
      const timer = window.setInterval(() => {
        const sec = Math.floor((Date.now() - startedAt) / 1000);
        setElapsed(sec);
        setThinkSeconds(sec);
      }, 500);
      return () => window.clearInterval(timer);
    }, [waiting]);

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

    const hasMessage = Boolean(message);
    const prevHasMessageRef = useRef(hasMessage);
    useEffect(() => {
      if (!prevHasMessageRef.current && hasMessage) {
        setReasoningExpanded(false);
      }
      prevHasMessageRef.current = hasMessage;
    }, [hasMessage]);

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
      const onPointer = (e: PointerEvent) => {
        if (!rowRef.current?.contains(e.target as Node)) setActionsOpen(false);
      };
      document.addEventListener('pointerdown', onPointer);
      return () => document.removeEventListener('pointerdown', onPointer);
    }, [actionsOpen]);

    const handleCopy = async () => {
      const ok = await copyText(message || errorMessage || reasoning || '');
      if (ok) {
        if (isError) {
          toast.success(t('codeCopied'));
          return;
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } else {
        toast.error(t('copyFailed'));
      }
    };

    const handleCopyErrorDetail = async (detail: string) => {
      const ok = await copyText(detail);
      if (ok) {
        setErrorDetailCopied(true);
        toast.success(t('errorDetailCopied'));
        setTimeout(() => setErrorDetailCopied(false), 2000);
      } else {
        toast.error(t('copyFailed'));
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

    const inlineActions = isLast || versionCount > 1;
    const spacing = inlineActions || isEditing ? 'mb-4' : isUser ? 'pb-6' : 'pb-8';
    const containerClasses = `group message-row flex min-w-0 ${spacing} ${isUser ? 'justify-end' : 'justify-start'}`;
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

    if (isUser && isEditing) {
      return (
        <div className={containerClasses}>
          <div className="flex flex-col items-stretch w-[min(720px,85%)]">
            <div
              className={`rounded-[16px] border px-3.5 py-2.5 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--accent)] ${classes.border} ${
                isDark ? 'bg-[#272521]' : 'bg-[#e9e3d8]'
              }`}
            >
              <textarea
                ref={editRef}
                aria-label={t('editResend')}
                value={editText}
                onChange={(e) => {
                  setEditText(e.target.value);
                  e.target.style.height = 'auto';
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 240)}px`;
                }}
                onKeyDown={(e) => {
                  if (shouldSubmitOnEnter(e)) {
                    e.preventDefault();
                    submitEdit();
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsEditing(false);
                  }
                }}
                className={`w-full bg-transparent text-[16px] sm:text-[15px] leading-7 outline-none resize-none ${classes.text}`}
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
      usage && typeof usage.durationMs === 'number' && usage.durationMs >= 200 && (usage.completionTokens ?? 0) > 0
        ? Math.round((usage.completionTokens ?? 0) / (usage.durationMs / 1000))
        : null;
    const duration = typeof usage?.durationMs === 'number' ? `${(usage.durationMs / 1000).toFixed(1)}s` : '';
    const estimatedPrefix = usage?.estimated ? t('usageEstimatedPrefix') : '';
    const usageTitle = usage
      ? [
          model,
          estimatedPrefix +
            t('usageTokensDetail', {
              prompt: usage.promptTokens || 0,
              completion: usage.completionTokens || 0,
              total: usage.totalTokens || 0,
            }),
          duration,
          tokPerSec ? `${tokPerSec} tok/s` : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : model;
    const footerModel = showModelLabel ? null : model;
    const footerStat =
      duration || (!model && usage?.totalTokens != null ? `${estimatedPrefix}${usage.totalTokens} tokens` : '');
    const providerName = resolveProviderName();
    const activeModelFallback = model || resolveCurrentModel();
    const showActionBar =
      !isTyping &&
      !(isStreaming && isLast) &&
      (message || reasoning || errorMessage || (images?.length ?? 0) > 0 || (attachments?.length ?? 0) > 0);

    const hasSeparateError = isError && Boolean(errorMessage);
    const bodyMarkdown = hasSeparateError ? message : isError ? '' : message;
    const rawError = isError ? errorMessage || message : '';
    const errorInfo = rawError ? classifyError(rawError, t) : null;
    const ErrorIcon = errorInfo ? ERROR_ICON_BY_CATEGORY[errorInfo.category] || AlertTriangle : null;
    const errorTone = errorInfo ? getErrorToneStyles(errorInfo.tone, isDark) : null;
    const busy = isStreaming || isCompressing;
    const canRetry = !isUser && isLast && !busy && Boolean(onRegenerate);
    const canResume = !isUser && isLast && !busy && canContinue && Boolean(onContinue);

    const moreActions: OverflowAction[] = [];
    let recovery: { label: string; icon: LucideIcon; run?: () => void; disabled?: boolean } | null = null;
    if (errorInfo?.primaryAction === 'settings' && onOpenSettings) {
      recovery = { label: t('openModelSettings'), icon: KeyRound, run: onOpenSettings };
    } else if (errorInfo?.primaryAction === 'new_chat') {
      if (canCompress && isLast && onCompressAndRetry) {
        recovery = {
          label: t(isCompressing ? 'compressing' : 'compressAndRetry'),
          icon: Minimize2,
          run: onCompressAndRetry,
          disabled: busy,
        };
        moreActions.push({ key: 'new', label: t('newChat'), icon: Plus, run: onNewChat });
      } else if (onNewChat) {
        recovery = { label: t('newChat'), icon: Plus, run: onNewChat };
      }
    }
    if (canRetry && (!isError || errorInfo?.showSwitchModel)) {
      moreActions.push({
        key: 'model',
        label: t('retryWithModel'),
        icon: ArrowLeftRight,
        run: () => setDialog('model'),
      });
    }
    if (errorInfo) {
      if (canResume && bodyMarkdown) {
        moreActions.push({ key: 'continue', label: t('continueGen'), icon: StepForward, run: onContinue });
      }
      if (errorInfo.detail) {
        moreActions.push({
          key: 'reason',
          label: t(errorDetailOpen ? 'showLess' : 'viewErrorDetail'),
          icon: errorDetailOpen ? ChevronUp : FileText,
          run: () => setErrorDetailOpen((v) => !v),
        });
      }
      moreActions.push({ key: 'copy', label: t('copy'), icon: Copy, run: () => void handleCopy() });
    } else if (!isUser && !busy && onBranch) {
      moreActions.push({
        key: 'branch',
        label: t('branchInNewChat'),
        icon: GitBranch,
        run: () => onBranch(messageId),
      });
    }
    if (!busy && onDelete) {
      moreActions.push({
        key: 'delete',
        label: t('deleteMsg'),
        icon: Trash2,
        danger: true,
        run: () => setDialog('delete'),
      });
    }
    const moreMenu = moreActions.length > 0 && (
      <OverflowMenu
        compact
        label={t('moreActions')}
        placement={isLast && !errorInfo && !isUser ? 'topLeft' : 'bottomRight'}
        actions={moreActions}
        onOpenChange={setMenuOpen}
      />
    );
    const RecoveryIcon = recovery?.icon;

    return (
      <div
        ref={rowRef}
        className={containerClasses}
        data-actions-open={actionsOpen || menuOpen || undefined}
        onClick={(e) => {
          const target = e.target as HTMLElement;
          if (!e.currentTarget.contains(target) || target.closest('button, a, input, textarea')) return;
          if (window.getSelection?.()?.toString()) return;
          if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
          setActionsOpen((open) => !open);
        }}
        onContextMenu={(e) => {
          const target = e.target as HTMLElement;
          if (!e.currentTarget.contains(target) || target.closest('button, a, input, textarea')) return;
          if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
          e.preventDefault();
          setActionsOpen(true);
        }}
      >
        <div className={contentContainerClasses}>
          {isUser && images && images.length > 0 && (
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
          {isUser && attachments && attachments.length > 0 && (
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
                    <span className="truncate" title={usageTitle}>{model}</span>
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
                          <div className={`text-xs leading-5 text-pretty ${classes.mutedText}`}>
                            {errorInfo.suggestion}
                          </div>
                        )}
                        {bodyMarkdown && (
                          <div className={`text-xs leading-5 text-pretty ${classes.tertiaryText}`}>
                            {t('partialContentKept')}
                          </div>
                        )}
                      </div>
                    </div>

                    {!isTyping && (
                      <div className="flex items-center gap-1 sm:gap-2 sm:pl-6 text-xs leading-5">
                        {recovery && RecoveryIcon && (
                          <button
                            type="button"
                            onClick={recovery.run}
                            disabled={recovery.disabled}
                            className={`inline-flex min-h-10 sm:min-h-8 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition-colors disabled:opacity-50 ${classes.accentBtn} ${classes.focusRing}`}
                          >
                            <RecoveryIcon size={14} strokeWidth={1.6} className="hidden shrink-0 min-[360px]:block" />
                            <span>{recovery.label}</span>
                          </button>
                        )}
                        {canRetry && (
                          <button
                            type="button"
                            onClick={() => onRegenerate?.()}
                            className={`inline-flex shrink-0 min-h-10 sm:min-h-8 items-center gap-1.5 rounded-lg px-2 py-1 font-medium transition-colors ${classes.focusRing} ${
                              !recovery && errorInfo.primaryAction === 'retry'
                                ? classes.accentBtn
                                : `${classes.mutedText} ${classes.buttonHover}`
                            }`}
                          >
                            <RefreshCw size={14} strokeWidth={1.6} className={recovery ? 'hidden sm:block' : ''} />
                            <span>{t('retry')}</span>
                          </button>
                        )}
                        {moreMenu}
                      </div>
                    )}

                    {errorInfo.detail && errorDetailOpen && (
                      <div
                        className={`ml-6 rounded-lg px-3 py-2.5 text-xs font-mono leading-5 space-y-2 ${errorTone.detail}`}
                      >
                        <div className="whitespace-pre-wrap break-all">{errorInfo.detail}</div>
                        <div className="flex justify-end items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleCopyErrorDetail(errorInfo.detail)}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-sans text-xs transition-colors ${classes.buttonHover} ${classes.focusRing}`}
                          >
                            {errorDetailCopied ? <Check size={12} strokeWidth={1.6} /> : <Copy size={12} strokeWidth={1.6} />}
                            <span>{t('copyErrorDetail')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setErrorDetailOpen(false)}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-sans text-xs transition-colors ${classes.buttonHover} ${classes.focusRing}`}
                          >
                            <ChevronUp size={13} strokeWidth={1.6} />
                            {t('showLess')}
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
          {showActionBar && (!errorInfo || versionCount > 1) && (
            <div
              {...(isCompressing ? ({ inert: '' } as Record<string, string>) : {})}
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
              {!errorInfo && (
                <>
                  <ActionButton title={t('copy')} onClick={() => void handleCopy()} classes={classes}>
                    {copied ? <Check size={15} strokeWidth={1.6} /> : <Copy size={15} strokeWidth={1.6} />}
                  </ActionButton>
                  {isUser && !isStreaming && onEdit && (
                    <ActionButton title={t('editResend')} onClick={startEdit} classes={classes}>
                      <Pencil size={15} strokeWidth={1.6} />
                    </ActionButton>
                  )}
                  {canRetry && (
                    <ActionButton title={t('regenerate')} onClick={() => onRegenerate?.()} classes={classes}>
                      <RefreshCw size={15} strokeWidth={1.6} />
                    </ActionButton>
                  )}
                  {canResume && onContinue && (
                    <ActionButton title={t('continueGen')} onClick={onContinue} classes={classes}>
                      <StepForward size={15} strokeWidth={1.6} />
                      <span className="ml-1">{t('continueGen')}</span>
                    </ActionButton>
                  )}
                  {moreMenu}
                </>
              )}
              {!isUser && !isError && (footerModel || footerStat) && (
                <span
                  title={usageTitle}
                  className={`pl-1.5 pr-1 sm:ml-auto sm:pl-3 sm:pr-0 flex items-center gap-1.5 min-w-0 max-w-full text-xs font-mono tabular-nums select-none whitespace-nowrap ${classes.tertiaryText}`}
                >
                  {footerModel && (
                    <span className="truncate max-w-[160px] sm:max-w-[220px]">
                      {footerModel}
                    </span>
                  )}
                  {footerModel && footerStat && <span aria-hidden="true">·</span>}
                  {footerStat && <span>{footerStat}</span>}
                </span>
              )}
            </div>
          )}
        </div>

        {isLast && !isUser && onRegenerate && (
          <Dialog
            open={dialog === 'model'}
            onClose={() => setDialog(null)}
            title={t('retryWithModel')}
            widthClass="max-w-[340px]"
            splitBody
          >
            <div className="flex flex-col max-h-[60dvh]">
              <ModelPickerPanel
                providerName={providerName}
                config={llmConfig}
                currentModel={activeModelFallback}
                onSelect={(nextModel) => {
                  setDialog(null);
                  onRegenerate({ model: nextModel });
                }}
                onProfileSelect={(profileId, nextModel) => {
                  setDialog(null);
                  onRegenerate({ model: nextModel, profileId });
                }}
                onClose={() => setDialog(null)}
              />
            </div>
          </Dialog>
        )}

        <ConfirmDialog
          open={dialog === 'delete'}
          title={t('deleteMsgConfirm')}
          okText={t('delete')}
          cancelText={t('cancel')}
          danger
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            setDialog(null);
            onDelete?.(messageId);
          }}
        />

        <Dialog
          open={Boolean(previewImage)}
          onClose={() => setPreviewImage(null)}
          title={previewImage?.name || undefined}
          ariaLabel={previewImage?.name || t('imageAltIndex', { n: 1 })}
          widthClass="max-w-[min(92vw,960px)]"
          headless={!previewImage?.name}
        >
          {previewImage && (
            <img
              src={previewImage.dataUrl}
              alt={previewImage.name || ''}
              className="max-h-[80vh] max-w-full rounded-xl object-contain mx-auto my-2 block"
            />
          )}
        </Dialog>
      </div>
    );
  }
);

ChatMessage.displayName = 'ChatMessage';

export default ChatMessage;
