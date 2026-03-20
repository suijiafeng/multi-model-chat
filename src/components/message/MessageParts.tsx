import React from 'react';
import { Check, ChevronUp, Copy, RefreshCw, type LucideIcon } from 'lucide-react';
import type { ThemeClasses } from '../../contexts/ThemeContext';
import type { ClassifiedError } from '../../utils/errorDisplay';
import type { ErrorToneStyles, MessageTFunc } from './messageHelpers';

const SLOW_HINT_SECONDS = 8;

export const LoadingIndicator = ({ elapsed, t }: { elapsed: number; t: MessageTFunc }) => (
  <div data-elapsed={elapsed} className="py-1 text-sm">
    <span className="thinking-shimmer font-medium">
      {elapsed >= SLOW_HINT_SECONDS ? t('slowResponse', { s: elapsed }) : t('thinkingStart')}
    </span>
  </div>
);

export const ActionButton = ({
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

export interface ErrorRecoveryAction {
  icon: LucideIcon;
  label: string;
  run: () => void;
  disabled?: boolean;
}

export interface MessageErrorCardProps {
  errorInfo: ClassifiedError;
  errorTone: ErrorToneStyles;
  ErrorIcon: LucideIcon | null;
  hasBodyMarkdown: boolean;
  isTyping: boolean;
  recovery: ErrorRecoveryAction | null;
  canRetry: boolean;
  moreMenu: React.ReactNode;
  errorDetailOpen: boolean;
  errorDetailCopied: boolean;
  classes: ThemeClasses;
  t: MessageTFunc;
  onRetry: () => void;
  onCopyDetail: (detail: string) => void;
  onCloseDetail: () => void;
}

export const MessageErrorCard = ({
  errorInfo,
  errorTone,
  ErrorIcon,
  hasBodyMarkdown,
  isTyping,
  recovery,
  canRetry,
  moreMenu,
  errorDetailOpen,
  errorDetailCopied,
  classes,
  t,
  onRetry,
  onCopyDetail,
  onCloseDetail,
}: MessageErrorCardProps) => {
  const RecoveryIcon = recovery?.icon;

  return (
    <div
      role="alert"
      className={`${hasBodyMarkdown ? 'mt-3' : ''} rounded-xl border px-4 py-3 space-y-2.5 ${errorTone.card}`}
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
          {hasBodyMarkdown && (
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
              onClick={onRetry}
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
              onClick={() => onCopyDetail(errorInfo.detail)}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-sans text-xs transition-colors ${classes.buttonHover} ${classes.focusRing}`}
            >
              {errorDetailCopied ? <Check size={12} strokeWidth={1.6} /> : <Copy size={12} strokeWidth={1.6} />}
              <span>{t('copyErrorDetail')}</span>
            </button>
            <button
              type="button"
              onClick={onCloseDetail}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-sans text-xs transition-colors ${classes.buttonHover} ${classes.focusRing}`}
            >
              <ChevronUp size={13} strokeWidth={1.6} />
              {t('showLess')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
