import React from 'react';
import { Check, ChevronDown, Copy, type LucideIcon } from 'lucide-react';
import type { ThemeClasses } from '../../contexts/ThemeContext';
import type { ClassifiedError } from '../../utils/errorDisplay';
import type { ErrorToneStyles, MessageTFunc } from './messageHelpers';

const SLOW_HINT_SECONDS = 8;

export const LoadingIndicator = ({ elapsed, t }: { elapsed: number; t: MessageTFunc }) => (
  <div data-elapsed={elapsed} className="py-1 text-sm">
    <span className="thinking-shimmer font-medium tabular-nums">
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
  key: string;
  icon?: LucideIcon;
  label: string;
  run: () => void;
  disabled?: boolean;
}

export interface MessageErrorCardProps {
  errorInfo: ClassifiedError;
  titleOverride?: string;
  errorTone: ErrorToneStyles;
  ErrorIcon: LucideIcon | null;
  hasBodyMarkdown: boolean;
  isTyping: boolean;
  primaryAction: ErrorRecoveryAction | null;
  secondaryActions: ErrorRecoveryAction[];
  moreMenu: React.ReactNode;
  errorDetailOpen: boolean;
  errorDetailCopied: boolean;
  classes: ThemeClasses;
  t: MessageTFunc;
  onToggleDetail: () => void;
  onCopyDetail: (detail: string) => void;
}

export const MessageErrorCard = ({
  errorInfo,
  titleOverride,
  errorTone,
  ErrorIcon,
  hasBodyMarkdown,
  isTyping,
  primaryAction,
  secondaryActions,
  moreMenu,
  errorDetailOpen,
  errorDetailCopied,
  classes,
  t,
  onToggleDetail,
  onCopyDetail,
}: MessageErrorCardProps) => {
  const displayTitle = titleOverride || errorInfo.title;
  const hasSuggestion = Boolean(errorInfo.suggestion?.trim());
  const hasActions = !isTyping && (Boolean(primaryAction) || secondaryActions.length > 0);
  const isCompactHistorical = !hasActions && !hasSuggestion;
  const PrimaryIcon = primaryAction?.icon;

  return (
    <div
      role="alert"
      className={`${hasBodyMarkdown ? 'mt-3' : ''} rounded-[10px] border transition-colors duration-150 ${
        isCompactHistorical ? `px-3.5 py-2.5 ${errorTone.compactCard}` : `px-3.5 py-3 space-y-2.5 ${errorTone.card}`
      }`}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2 min-w-0 flex-1">
          {ErrorIcon && (
            <ErrorIcon
              size={15}
              strokeWidth={1.7}
              className={`mt-0.5 shrink-0 ${errorTone.icon}`}
              aria-hidden="true"
            />
          )}
          <div className="min-w-0 flex-1 space-y-0.5">
            <div
              className={`leading-5 font-medium text-pretty ${
                isCompactHistorical ? `text-xs ${classes.mutedText}` : `text-sm ${errorTone.title}`
              }`}
            >
              {displayTitle}
            </div>
            {hasSuggestion && (
              <div className={`text-xs leading-5 text-pretty ${classes.mutedText}`}>
                {errorInfo.suggestion}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-0.5 shrink-0 -mr-1 -my-0.5">
          {errorInfo.detail && (
            <button
              type="button"
              onClick={onToggleDetail}
              aria-expanded={errorDetailOpen}
              className={`inline-flex h-7 max-sm:h-9 items-center gap-1 rounded-[8px] px-2 text-xs transition-colors duration-150 ${classes.tertiaryText} ${classes.buttonHover} ${classes.focusRing}`}
            >
              <span>{errorDetailOpen ? t('showLess') : t('viewErrorDetail')}</span>
              <ChevronDown
                size={12}
                strokeWidth={1.7}
                className={`transition-transform duration-150 ${errorDetailOpen ? 'rotate-180' : ''}`}
              />
            </button>
          )}
          {isCompactHistorical && !isTyping && moreMenu}
        </div>
      </div>

      {hasActions && (
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 sm:pl-[23px] text-xs leading-5">
          {primaryAction && (
            <button
              type="button"
              onClick={primaryAction.run}
              disabled={primaryAction.disabled}
              className={`inline-flex min-h-9 max-sm:min-h-10 sm:min-h-[30px] items-center justify-center gap-1.5 rounded-[8px] px-3 py-1 font-medium transition-colors disabled:opacity-50 ${classes.accentBtn} ${classes.focusRing}`}
            >
              {PrimaryIcon && <PrimaryIcon size={13} strokeWidth={1.7} className="shrink-0" />}
              <span>{primaryAction.label}</span>
            </button>
          )}
          {secondaryActions.map((action, idx) => (
            <button
              key={action.key}
              type="button"
              onClick={action.run}
              disabled={action.disabled}
              className={`inline-flex min-h-9 max-sm:min-h-10 sm:min-h-[30px] items-center justify-center gap-1.5 rounded-[8px] px-2.5 py-1 font-medium transition-colors disabled:opacity-50 ${classes.focusRing} ${
                idx === 0 && primaryAction
                  ? `${classes.accentSoft} ${classes.buttonHover}`
                  : `${classes.mutedText} ${classes.buttonHover}`
              }`}
            >
              <span>{action.label}</span>
            </button>
          ))}
          {moreMenu}
        </div>
      )}

      {errorInfo.detail && errorDetailOpen && (
        <div className={`rounded-[8px] px-3 py-2.5 text-xs leading-5 space-y-1.5 ${errorTone.detail}`}>
          <div className="flex items-center justify-between gap-2">
            <span className={`font-mono text-xs tabular-nums ${classes.tertiaryText}`}>
              {errorInfo.codeBadge || t('errorBoundaryDetailLabel')}
            </span>
            <button
              type="button"
              onClick={() => onCopyDetail(errorInfo.detail)}
              className={`inline-flex min-h-7 max-sm:min-h-9 items-center gap-1 rounded-[6px] px-2 font-sans text-xs transition-colors ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
            >
              {errorDetailCopied ? <Check size={12} strokeWidth={1.7} /> : <Copy size={12} strokeWidth={1.6} />}
              <span>{errorDetailCopied ? t('codeCopied') : t('copy')}</span>
            </button>
          </div>
          <div className="font-mono whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
            {errorInfo.detail}
          </div>
        </div>
      )}
    </div>
  );
};
