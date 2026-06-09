import React, { useState, useRef, useEffect, useMemo } from 'react';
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
  KeyRound,
  AlertTriangle,
  Plus,
  Minimize2,
  ArrowLeftRight,
  Download,
} from 'lucide-react';
import MarkdownRenderer from './MarkdownRenderer';
import AttachmentPreviewDialog from './AttachmentPreviewDialog';
import OverflowMenu, { type OverflowAction } from './OverflowMenu';
import { ModelPickerPanel } from './ModelSelector';
import { ConfirmDialog, Dialog } from './ui';
import {
  ActionButton,
  LoadingIndicator,
  MessageErrorCard,
  type ErrorRecoveryAction,
} from './message/MessageParts';
import {
  ERROR_ICON_BY_CATEGORY,
  formatSeconds,
  getErrorToneStyles,
} from './message/messageHelpers';
import { formatFileSize } from '../utils/attachments';
import { shouldSubmitOnEnter } from '../utils/ime';
import { isFinePointer } from '../utils/topLayer';
import { classifyError } from '../utils/errorDisplay';
import { useLanguage } from '../hooks';
import { useCopyFeedback } from '../hooks/useCopyFeedback';
import { useLlmConfig, resolveProviderName, resolveCurrentModel } from '../store/llmConfig';
import type { ArtifactItem, FileAttachment, ImageAttachment, TokenUsage } from '../types';
import type { RegenerateOptions } from '../hooks/useChat';

const USER_COLLAPSE_CHARS = 700;
const USER_COLLAPSE_LINES = 12;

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
  interrupted?: boolean;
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
  hasAlternativeModel?: boolean;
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
    interrupted = false,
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
    hasAlternativeModel = true,
    activeArtifactId = null,
    onOpenArtifact = null,
  }: ChatMessageProps) => {
    const { isDark, classes } = useTheme();
    const { t } = useLanguage();
    const llmConfig = useLlmConfig();
    const { copied, copy: copyMessage } = useCopyFeedback();
    const { copied: errorDetailCopied, copy: copyErrorDetail } = useCopyFeedback();
    const [isEditing, setIsEditing] = useState(false);
    const [editText, setEditText] = useState(message);
    const [reasoningExpanded, setReasoningExpanded] = useState(false);
    const [errorDetailOpen, setErrorDetailOpen] = useState(false);
    const [previewImage, setPreviewImage] = useState<ImageAttachment | null>(null);
    const [previewAttachment, setPreviewAttachment] = useState<FileAttachment | null>(null);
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

    const handleCopy = () =>
      void copyMessage(
        message || errorMessage || reasoning || '',
        isError ? { successKey: 'codeCopied', markCopied: false } : undefined
      );

    const handleCopyErrorDetail = (detail: string) =>
      void copyErrorDetail(detail, { successKey: 'errorDetailCopied' });

    const startEdit = () => {
      setEditText(message);
      setIsEditing(true);
    };

    const submitEdit = () => {
      if (isCompressing || isStreaming) return;
      const next = editText.trim();
      if (!next || next === message.trim()) return;
      setIsEditing(false);
      onEdit?.(messageId, next);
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
      min-w-0 max-w-full text-body leading-7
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
              className={`rounded-[16px] border px-3.5 py-2.5 focus-within:outline focus-within:outline-[1.5px] focus-within:outline-offset-1 focus-within:outline-[color:var(--focus-ring)] ${classes.border} ${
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
                className={`w-full bg-transparent text-[16px] sm:text-body leading-7 outline-none resize-none ${classes.text}`}
              />
              <div className="flex items-center justify-end gap-2 mt-2">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className={`min-h-9 max-sm:min-h-10 rounded-[8px] px-3 text-xs font-medium transition-colors duration-150 ease-out ${classes.focusRing} ${classes.mutedText} ${classes.buttonHover}`}
                >
                  {t('cancel')}
                </button>
                <button
                  type="button"
                  onClick={submitEdit}
                  disabled={isCompressing || isStreaming || !editText.trim() || editText.trim() === message.trim()}
                  className={`min-h-9 max-sm:min-h-10 rounded-[8px] px-3 text-xs font-medium transition-colors duration-150 ease-out ${classes.focusRing} active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100 ${classes.accentBtn}`}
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

    const canSwitchModel = canRetry && hasAlternativeModel;

    const moreActions: OverflowAction[] = [];
    let primaryErrorAction: ErrorRecoveryAction | null = null;
    const secondaryErrorActions: ErrorRecoveryAction[] = [];

    if (errorInfo) {
      const openModelSwitch = () => setDialog('model');
      if (isLast && !busy) {
        if (hasSeparateError && bodyMarkdown && canResume && onContinue) {
          primaryErrorAction = { key: 'continue', label: t('continueGen'), icon: StepForward, run: onContinue };
          if (canRetry && errorInfo.canRetry && onRegenerate) {
            secondaryErrorActions.push({ key: 'retry', label: t('regenerate'), run: () => onRegenerate() });
          }
          if (canSwitchModel && errorInfo.showSwitchModel) {
            secondaryErrorActions.push({ key: 'model', label: t('switchModelRetry'), run: openModelSwitch });
          }
        } else if (errorInfo.primaryAction === 'settings') {
          if (onOpenSettings) {
            primaryErrorAction = { key: 'settings', label: t('openModelSettings'), icon: KeyRound, run: onOpenSettings };
          }
          if (canSwitchModel && errorInfo.showSwitchModel) {
            secondaryErrorActions.push({ key: 'model', label: t('switchModelRetry'), run: openModelSwitch });
          }
          if (canRetry && errorInfo.canRetry && onRegenerate) {
            moreActions.push({ key: 'retry', label: t('retry'), icon: RefreshCw, run: () => onRegenerate() });
          }
        } else if (errorInfo.primaryAction === 'new_chat') {
          if (canCompress && onCompressAndRetry) {
            primaryErrorAction = {
              key: 'compress',
              label: t(isCompressing ? 'compressing' : 'compressAndRetry'),
              icon: Minimize2,
              run: onCompressAndRetry,
              disabled: busy,
            };
            if (onNewChat) {
              secondaryErrorActions.push({ key: 'new', label: t('newChat'), run: onNewChat });
            }
          } else if (onNewChat) {
            primaryErrorAction = { key: 'new', label: t('newChat'), icon: Plus, run: onNewChat };
          }
        } else if (errorInfo.category === 'contentFilter') {
          if (canSwitchModel && errorInfo.showSwitchModel) {
            primaryErrorAction = { key: 'model', label: t('switchModelRetry'), icon: ArrowLeftRight, run: openModelSwitch };
            if (onRegenerate) {
              secondaryErrorActions.push({ key: 'retry', label: t('retry'), run: () => onRegenerate() });
            }
          } else if (canRetry && onRegenerate) {
            primaryErrorAction = { key: 'retry', label: t('retry'), icon: RefreshCw, run: () => onRegenerate() };
          }
        } else if (canRetry && errorInfo.canRetry && onRegenerate) {
          primaryErrorAction = { key: 'retry', label: t('retry'), icon: RefreshCw, run: () => onRegenerate() };
          if (canSwitchModel && errorInfo.showSwitchModel) {
            secondaryErrorActions.push({ key: 'model', label: t('switchModelRetry'), run: openModelSwitch });
          }
        }
      }

      if (bodyMarkdown) {
        moreActions.push({ key: 'copy', label: t('copy'), icon: Copy, run: () => void handleCopy() });
      }
    } else {
      if (canSwitchModel) {
        moreActions.push({
          key: 'model',
          label: t('retryWithModel'),
          icon: ArrowLeftRight,
          run: () => setDialog('model'),
        });
      }
      if (!isUser && !busy && onBranch) {
        moreActions.push({
          key: 'branch',
          label: t('branchInNewChat'),
          icon: GitBranch,
          run: () => onBranch(messageId),
        });
      }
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
    const errorTitleOverride =
      errorInfo &&
      hasSeparateError &&
      bodyMarkdown &&
      (errorInfo.category === 'timeout' || errorInfo.category === 'network' || errorInfo.category === 'server')
        ? t('streamInterrupted')
        : undefined;
    const isManuallyStopped = !isUser && !isError && !isTyping && interrupted && Boolean(bodyMarkdown);

    return (
      <div
        ref={rowRef}
        className={containerClasses}
        data-actions-open={actionsOpen || menuOpen || undefined}
        onClick={(e) => {
          const target = e.target as HTMLElement;
          if (!e.currentTarget.contains(target) || target.closest('button, a, input, textarea')) return;
          if (window.getSelection?.()?.toString()) return;
          if (isFinePointer()) return;
          setActionsOpen((open) => !open);
        }}
        onContextMenu={(e) => {
          const target = e.target as HTMLElement;
          if (!e.currentTarget.contains(target) || target.closest('button, a, input, textarea')) return;
          if (isFinePointer()) return;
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
                  title={t('artifactClickPreview')}
                  aria-label={img.name ? `${img.name} · ${t('artifactClickPreview')}` : t('artifactClickPreview')}
                  className={`block rounded-[10px] overflow-hidden ${classes.focusRing}`}
                >
                  <img
                    src={img.dataUrl}
                    alt={img.name || t('imageAltIndex', { n: i + 1 })}
                    loading="lazy"
                    decoding="async"
                    className={`max-h-48 max-w-[240px] rounded-[10px] object-cover border ${classes.border}`}
                  />
                </button>
              ))}
            </div>
          )}
          {isUser && attachments && attachments.length > 0 && (
            <div className="flex flex-wrap justify-end gap-2 mb-2">
              {attachments.map((file, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setPreviewAttachment(file)}
                  title={t('attachmentClickPreview')}
                  className={`flex items-center gap-2 rounded-[10px] border px-3 py-2 max-w-[240px] text-left transition-colors ${classes.subtle} ${classes.hairline} ${classes.buttonHover} ${classes.focusRing}`}
                >
                  <FileText size={15} strokeWidth={1.6} className={`shrink-0 ${classes.mutedText}`} />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium">{file.name}</div>
                    <div className={`text-xs tabular-nums ${classes.mutedText}`}>
                      {formatFileSize(file.size)}
                      {file.truncated ? ` · ${t('truncatedTag')}` : ''}
                    </div>
                  </div>
                </button>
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
                    className={`mt-1.5 inline-flex items-center gap-1 text-xs font-medium underline underline-offset-4 transition-colors ${classes.mutedText} ${classes.hoverText} ${classes.focusRing}`}
                  >
                    <span>{userExpanded ? t('showLess') : t('showMore')}</span>
                  </button>
                )}
              </div>
            ) : message || reasoning || errorMessage || (images && images.length > 0) ? (
              <>
                {showModelLabel && model && (
                  <div className={`mb-1.5 font-mono text-xs leading-none select-none truncate ${classes.tertiaryText}`} title={usageTitle}>
                    {model}
                  </div>
                )}
                {reasoning && (
                  <div className="mb-3 space-y-2 text-xs leading-5 tabular-nums">
                    <button
                      type="button"
                      onClick={() => setReasoningExpanded((v) => !v)}
                      aria-expanded={reasoningExpanded}
                      className={`inline-flex min-h-8 max-sm:min-h-10 items-center gap-1.5 rounded-[8px] px-2 -ml-2 text-sm font-medium select-none transition-colors ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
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
                {!isUser && images && images.length > 0 && (
                  <div className={`${bodyMarkdown ? 'mt-3' : ''} flex flex-wrap gap-3`}>
                    {images.map((img, i) => (
                      <div
                        key={`${img.name}-${i}`}
                        className={`group/genimg relative overflow-hidden rounded-[12px] border ${classes.border} ${classes.subtle}`}
                      >
                        <button
                          type="button"
                          onClick={() => setPreviewImage(img)}
                          title={t('artifactClickPreview')}
                          aria-label={img.name ? `${img.name} · ${t('artifactClickPreview')}` : t('artifactClickPreview')}
                          className={`block ${classes.focusRing}`}
                        >
                          <img
                            src={img.dataUrl}
                            alt={img.name || t('imageAltIndex', { n: i + 1 })}
                            loading="lazy"
                            decoding="async"
                            className="max-h-[420px] max-w-full sm:max-w-[420px] object-contain block"
                          />
                        </button>
                        <a
                          href={img.dataUrl}
                          download={img.name || `generated-${i + 1}.png`}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={t('download')}
                          aria-label={t('download')}
                          className={`absolute top-2 right-2 inline-flex size-9 sm:size-8 items-center justify-center rounded-[8px] border backdrop-blur-sm transition-opacity duration-150 [@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover/genimg:opacity-100 focus-visible:opacity-100 ${classes.panel} ${classes.border} ${classes.buttonText} ${classes.buttonHover} ${classes.focusRing}`}
                        >
                          <Download size={14} strokeWidth={1.6} />
                        </a>
                      </div>
                    ))}
                  </div>
                )}
                {errorInfo && errorTone && (
                  <MessageErrorCard
                    errorInfo={errorInfo}
                    titleOverride={errorTitleOverride}
                    errorTone={errorTone}
                    ErrorIcon={ErrorIcon}
                    hasBodyMarkdown={Boolean(bodyMarkdown)}
                    isTyping={isTyping}
                    primaryAction={primaryErrorAction}
                    secondaryActions={secondaryErrorActions}
                    moreMenu={moreMenu}
                    errorDetailOpen={errorDetailOpen}
                    errorDetailCopied={errorDetailCopied}
                    classes={classes}
                    t={t}
                    onToggleDetail={() => setErrorDetailOpen((v) => !v)}
                    onCopyDetail={(detail) => void handleCopyErrorDetail(detail)}
                  />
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
                  : `history-actions absolute top-full flex-wrap max-sm:[&>button]:size-10 ${
                      isUser ? 'right-0 w-max min-h-6 sm:[&>button]:h-6' : 'inset-x-0 min-h-8'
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
                    className={`inline-flex h-7 w-7 max-sm:h-10 max-sm:w-10 items-center justify-center rounded-[8px] transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${classes.buttonHover} ${classes.focusRing}`}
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
                    className={`inline-flex h-7 w-7 max-sm:h-10 max-sm:w-10 items-center justify-center rounded-[8px] transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${classes.buttonHover} ${classes.focusRing}`}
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
              {!isUser && !isError && (isManuallyStopped || footerModel || footerStat) && (
                <span
                  title={usageTitle}
                  className={`pl-1.5 pr-1 sm:ml-auto sm:pl-3 sm:pr-0 flex items-center gap-1.5 min-w-0 max-w-full text-xs font-mono tabular-nums select-none whitespace-nowrap ${classes.tertiaryText}`}
                >
                  {isManuallyStopped && (
                    <span className="font-sans">{t('generationStopped')}</span>
                  )}
                  {isManuallyStopped && (footerModel || footerStat) && <span aria-hidden="true">·</span>}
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
                onOpenSettings={
                  onOpenSettings
                    ? () => {
                        setDialog(null);
                        onOpenSettings();
                      }
                    : undefined
                }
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
          title={previewImage?.name || t('imageAltIndex', { n: 1 })}
          ariaLabel={previewImage?.name || t('imageAltIndex', { n: 1 })}
          widthClass="max-w-[min(92vw,960px)]"
          footer={
            previewImage ? (
              <div className="flex items-center justify-end gap-2">
                <a
                  href={previewImage.dataUrl}
                  download={previewImage.name || 'image.png'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex min-h-9 max-sm:min-h-10 items-center gap-1.5 rounded-[8px] px-3 text-xs font-medium transition-colors ${classes.subtle} ${classes.text} ${classes.buttonHover} ${classes.focusRing}`}
                >
                  <Download size={14} strokeWidth={1.6} />
                  <span>{t('download')}</span>
                </a>
              </div>
            ) : undefined
          }
        >
          {previewImage && (
            <img
              src={previewImage.dataUrl}
              alt={previewImage.name || ''}
              className="max-h-[75vh] max-w-full rounded-xl object-contain mx-auto my-2 block"
            />
          )}
        </Dialog>

        <AttachmentPreviewDialog
          attachment={previewAttachment}
          onClose={() => setPreviewAttachment(null)}
        />
      </div>
    );
  }
);

ChatMessage.displayName = 'ChatMessage';

export default ChatMessage;
