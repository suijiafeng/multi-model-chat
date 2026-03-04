import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Plus, X } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';
import {
  isValidCustomHeaderName,
  MAX_CUSTOM_HEADERS,
  normalizeCompat,
} from '../../../shared/llmProtocol';
import type { CompatConfig, LlmProfile } from '../../types';
import { Input, Select } from '../ui';

interface HeaderDraftRow {
  id: number;
  name: string;
  value: string;
}

export interface CompatSectionProps {
  profile: LlmProfile;
  profileKey: string;
  isOpen: boolean;
  resetSignal: boolean;
  onPatch: (patch: Partial<LlmProfile>) => void;
  disabled?: boolean;
}

const CompatSection = ({
  profile,
  profileKey,
  isOpen,
  resetSignal,
  onPatch,
  disabled = false,
}: CompatSectionProps) => {
  const { isDark, classes } = useTheme();
  const { t } = useLanguage();
  const [compatOpen, setCompatOpen] = useState(false);
  const [headerDrafts, setHeaderDrafts] = useState<HeaderDraftRow[]>([]);
  const headerSeqRef = useRef(0);

  useEffect(() => {
    setCompatOpen(false);
  }, [profileKey, isOpen]);

  useEffect(() => {
    const entries = Object.entries(profile?.compat?.extraHeaders || {});
    setHeaderDrafts(
      entries.map(([name, value]) => ({
        id: headerSeqRef.current++,
        name,
        value: String(value ?? ''),
      }))
    );
    // Sync draft rows only when switching profile, reopening modal, or finishing backend load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileKey, isOpen, resetSignal]);

  const rawCompat: Record<string, unknown> =
    profile?.compat && typeof profile.compat === 'object' ? { ...profile.compat } : {};
  const compat = normalizeCompat(rawCompat);
  const overrideCount = Object.keys(compat).filter((k) => k !== 'authHeader').length;
  const authTypeVal = typeof rawCompat.authType === 'string' ? rawCompat.authType : 'auto';
  const authHeaderRaw = typeof rawCompat.authHeader === 'string' ? rawCompat.authHeader : '';
  const authHeaderInvalid =
    authTypeVal === 'custom' &&
    authHeaderRaw.trim() !== '' &&
    !isValidCustomHeaderName(authHeaderRaw);

  const labelCls = `block text-xs font-medium ${classes.mutedText}`;
  const helpTextCls = `text-xs leading-relaxed ${classes.mutedText}`;
  const errorTextCls = isDark ? 'text-red-400' : 'text-red-600';

  const setField = (key: string, value: string | boolean | undefined) => {
    const next: Record<string, unknown> = { ...rawCompat };
    if (value === 'auto' || value === undefined || value === '') delete next[key];
    else next[key] = value;
    if (key === 'authType' && value !== 'custom') delete next.authHeader;
    onPatch({ compat: next as CompatConfig });
  };

  const syncDraftsToCompat = (drafts: HeaderDraftRow[]) => {
    setHeaderDrafts(drafts);
    const extraHeaders: Record<string, string> = {};
    for (const row of drafts) {
      const name = row.name.trim();
      const val = row.value;
      if (!name || !val.trim()) continue;
      extraHeaders[name] = val;
    }
    const next: Record<string, unknown> = { ...rawCompat };
    if (Object.keys(extraHeaders).length > 0) next.extraHeaders = extraHeaders;
    else delete next.extraHeaders;
    onPatch({ compat: next as CompatConfig });
  };

  const streamUsageVal =
    compat.streamUsage === true ? 'on' : compat.streamUsage === false ? 'off' : 'auto';

  return (
    <div className={`pt-2 border-t ${classes.hairline}`}>
      <button
        type="button"
        onClick={() => setCompatOpen((v) => !v)}
        disabled={disabled}
        aria-expanded={compatOpen}
        className={`flex min-h-10 sm:min-h-8 items-center gap-1.5 rounded-lg text-xs py-1 transition-colors ${classes.mutedText} ${classes.focusRing} hover:opacity-100 disabled:opacity-50`}
      >
        <ChevronRight
          size={13}
          strokeWidth={1.6}
          className={`transition-transform duration-150 ${compatOpen ? 'rotate-90' : ''}`}
        />
        <span>{t('set.compatToggle')}</span>
        {overrideCount > 0 && (
          <span className={`font-mono text-[11px] tabular-nums ${classes.accentText}`}>
            {overrideCount}
          </span>
        )}
      </button>
      {compatOpen && (
        <div className="pt-2.5 space-y-2.5">
          <p className={helpTextCls}>{t('set.compatHint')}</p>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={labelCls}>{t('set.compatAuthType')}</span>
              <Select
                size="sm"
                aria-label={t('set.compatAuthType')}
                value={authTypeVal}
                onChange={(v) => setField('authType', v)}
                disabled={disabled}
                wrapperClassName="w-full sm:w-[228px]"
                options={[
                  { value: 'auto', label: t('set.compatAuthAuto') },
                  { value: 'bearer', label: t('set.compatAuthBearer') },
                  { value: 'x-api-key', label: t('set.compatAuthXApiKey') },
                  { value: 'api-key', label: t('set.compatAuthApiKey') },
                  { value: 'x-goog-api-key', label: t('set.compatAuthGoogle') },
                  { value: 'custom', label: t('set.compatAuthCustom') },
                  { value: 'none', label: t('set.compatAuthNone') },
                ]}
              />
            </div>
            {authTypeVal === 'custom' && (
              <div className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={labelCls}>{t('set.compatAuthHeader')}</span>
                  <div className="w-full sm:w-[228px]">
                    <Input
                      size="sm"
                      aria-label={t('set.compatAuthHeader')}
                      value={authHeaderRaw}
                      onChange={(e) => {
                        onPatch({
                          compat: {
                            ...rawCompat,
                            authType: 'custom',
                            authHeader: e.target.value,
                          } as CompatConfig,
                        });
                      }}
                      disabled={disabled}
                      placeholder={t('set.compatAuthHeaderPlaceholder')}
                      status={authHeaderInvalid ? 'error' : undefined}
                      className="font-mono text-xs"
                    />
                  </div>
                </div>
                {authHeaderInvalid && (
                  <p className={`text-[11px] sm:text-right ${errorTextCls}`}>
                    {t('set.compatAuthHeaderInvalid')}
                  </p>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={labelCls}>{t('set.compatThinkingFormat')}</span>
              <Select
                size="sm"
                aria-label={t('set.compatThinkingFormat')}
                value={compat.thinkingFormat || 'auto'}
                onChange={(v) => setField('thinkingFormat', v)}
                disabled={disabled}
                wrapperClassName="w-full sm:w-[228px]"
                options={[
                  { value: 'auto', label: t('set.compatAuto') },
                  { value: 'none', label: t('set.compatNone') },
                  { value: 'reasoning_effort', label: t('set.compatFmtReasoningEffort') },
                  {
                    value: 'reasoning_effort_with_none',
                    label: t('set.compatFmtReasoningEffortNone'),
                  },
                  { value: 'thinking_budget', label: t('set.compatFmtThinkingBudget') },
                  { value: 'thinking_toggle', label: t('set.compatFmtThinkingToggle') },
                  { value: 'enable_thinking', label: t('set.compatFmtEnableThinking') },
                  { value: 'ollama_think', label: t('set.compatFmtOllamaThink') },
                ]}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={labelCls}>{t('set.compatTokenLimit')}</span>
              <Select
                size="sm"
                aria-label={t('set.compatTokenLimit')}
                value={compat.tokenLimitParam || 'auto'}
                onChange={(v) => setField('tokenLimitParam', v)}
                disabled={disabled}
                wrapperClassName="w-full sm:w-[228px]"
                options={[
                  { value: 'auto', label: t('set.compatAuto') },
                  { value: 'max_tokens', label: 'max_tokens' },
                  { value: 'max_completion_tokens', label: 'max_completion_tokens' },
                ]}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={labelCls}>{t('set.compatStreamUsage')}</span>
              <Select
                size="sm"
                aria-label={t('set.compatStreamUsage')}
                value={streamUsageVal}
                onChange={(v) =>
                  setField('streamUsage', v === 'on' ? true : v === 'off' ? false : 'auto')
                }
                disabled={disabled}
                wrapperClassName="w-full sm:w-[228px]"
                options={[
                  { value: 'auto', label: t('set.compatAuto') },
                  { value: 'on', label: t('set.compatEnabled') },
                  { value: 'off', label: t('set.compatDisabled') },
                ]}
              />
            </div>
            <div className={`pt-2 border-t space-y-1.5 ${classes.hairline}`}>
              <div className="flex items-center justify-between gap-2">
                <span className={labelCls}>{t('set.compatExtraHeaders')}</span>
                <button
                  type="button"
                  disabled={disabled || headerDrafts.length >= MAX_CUSTOM_HEADERS}
                  onClick={() =>
                    syncDraftsToCompat([
                      ...headerDrafts,
                      { id: headerSeqRef.current++, name: '', value: '' },
                    ])
                  }
                  className={`inline-flex items-center gap-1 text-xs transition-colors ${classes.mutedText} hover:opacity-100 disabled:opacity-40`}
                >
                  <Plus size={12} strokeWidth={1.6} />
                  <span>{t('set.compatAddHeader')}</span>
                </button>
              </div>
              {headerDrafts.length > 0 && (
                <div className="space-y-1.5">
                  {headerDrafts.map((row) => {
                    const trimmedName = row.name.trim();
                    const nameInvalid =
                      trimmedName !== '' && !isValidCustomHeaderName(trimmedName);
                    const valInvalid = /[\r\n]/.test(row.value) || row.value.trim().length > 512;
                    return (
                      <div key={row.id} className="space-y-1">
                        <div className="flex items-center gap-1.5">
                          <Input
                            size="sm"
                            aria-label={t('set.compatHeaderNamePlaceholder')}
                            value={row.name}
                            disabled={disabled}
                            status={nameInvalid ? 'error' : undefined}
                            placeholder={t('set.compatHeaderNamePlaceholder')}
                            onChange={(e) =>
                              syncDraftsToCompat(
                                headerDrafts.map((d) =>
                                  d.id === row.id ? { ...d, name: e.target.value } : d
                                )
                              )
                            }
                            className="w-[42%] font-mono text-xs"
                          />
                          <Input
                            size="sm"
                            aria-label={t('set.compatHeaderValuePlaceholder')}
                            value={row.value}
                            disabled={disabled}
                            status={valInvalid ? 'error' : undefined}
                            placeholder={t('set.compatHeaderValuePlaceholder')}
                            onChange={(e) =>
                              syncDraftsToCompat(
                                headerDrafts.map((d) =>
                                  d.id === row.id ? { ...d, value: e.target.value } : d
                                )
                              )
                            }
                            className="flex-1 font-mono text-xs"
                          />
                          <button
                            type="button"
                            disabled={disabled}
                            aria-label={t('delete')}
                            onClick={() =>
                              syncDraftsToCompat(headerDrafts.filter((d) => d.id !== row.id))
                            }
                            className={`shrink-0 rounded p-1 transition-colors ${classes.mutedText} ${classes.buttonHover}`}
                          >
                            <X size={13} strokeWidth={1.6} />
                          </button>
                        </div>
                        {nameInvalid && (
                          <p className={`text-[11px] ${errorTextCls}`}>
                            {t('set.compatHeaderInvalid')}
                          </p>
                        )}
                        {valInvalid && (
                          <p className={`text-[11px] ${errorTextCls}`}>
                            {t('set.compatHeaderValueInvalid')}
                          </p>
                        )}
                      </div>
                    );
                  })}
                  <p className={`text-[11px] leading-relaxed ${classes.tertiaryText}`}>
                    {t('set.compatExtraHeadersHint')}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CompatSection;
