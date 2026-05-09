import { useId, type ReactNode } from 'react';
import { CheckCircle2, Loader2, XCircle, Zap } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';
import { isNonChatModel } from '../../utils/modelList';
import type { LlmProfile } from '../../types';
import { Button, Input, PasswordInput, TagMultiSelect } from '../ui';

export interface TestConnectionProps {
  onTest: () => void;
  state: 'idle' | 'testing' | 'ok' | 'fail';
  message?: string;
  disabled?: boolean;
  disabledHint?: string;
  successCls: string;
  errorCls: string;
}

export const TestConnection = ({
  onTest,
  state,
  message: msg,
  disabled,
  disabledHint,
  successCls,
  errorCls,
}: TestConnectionProps) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  return (
    <div className="flex flex-row-reverse items-center gap-3 flex-wrap">
      <Button
        size="sm"
        onClick={onTest}
        disabled={disabled || state === 'testing'}
        title={disabled && disabledHint ? disabledHint : undefined}
        icon={
          state === 'testing' ? (
            <Loader2 size={14} strokeWidth={1.6} className="animate-spin inline" />
          ) : state === 'ok' ? (
            <CheckCircle2 size={15} strokeWidth={1.6} className={`inline ${classes.accentText}`} />
          ) : state === 'fail' ? (
            <XCircle size={15} strokeWidth={1.6} className={`inline ${classes.dangerText}`} />
          ) : (
            <Zap size={14} strokeWidth={1.6} className="inline" />
          )
        }
      >
        {state === 'testing' ? t('set.testing') : t('set.testConnection')}
      </Button>
      {msg ? (
        <p role="status" className={`min-w-0 break-words text-xs ${state === 'ok' ? successCls : errorCls}`}>
          {msg}
        </p>
      ) : (
        disabled &&
        disabledHint && (
          <p className={`min-w-0 break-words text-xs ${classes.tertiaryText}`}>{disabledHint}</p>
        )
      )}
    </div>
  );
};

export interface ProviderFieldsProps {
  profile: LlmProfile;
  onPatch: (patch: Partial<LlmProfile>) => void;
  onResetTest: (clearMsg?: boolean) => void;
  apiUrlPlaceholder?: string;
  keySavedLabel?: string;
  keyWarning?: ReactNode;
  modelsLoading?: boolean;
  onOpenModels?: () => void;
  disabled?: boolean;
  readOnly?: boolean;
}

export const ProviderFields = ({
  profile,
  onPatch,
  onResetTest,
  apiUrlPlaceholder,
  keySavedLabel,
  keyWarning,
  modelsLoading = false,
  onOpenModels,
  disabled = false,
  readOnly = false,
}: ProviderFieldsProps) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const urlInputId = useId();
  const keyInputId = useId();
  const modelsInputId = useId();
  const hasSavedKey = Boolean(profile.hasApiKey && !profile.clearApiKey);
  const labelCls = `block text-xs font-medium ${classes.mutedText}`;

  return (
    <>
      <div className="space-y-1.5">
        <label htmlFor={urlInputId} className={labelCls}>
          {t('apiUrl')}
        </label>
        <Input
          id={urlInputId}
          value={profile.apiUrl}
          onChange={(e) => {
            onPatch({ apiUrl: e.target.value });
            onResetTest();
          }}
          placeholder={apiUrlPlaceholder}
          disabled={disabled}
          className="tabular-nums"
        />
      </div>

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <label htmlFor={keyInputId} className={labelCls}>
            {t('apiKey')}
          </label>
          {hasSavedKey && !profile.apiKey && (
            <span className={`text-xs ${classes.mutedText}`}>
              {keySavedLabel || t('set.saved')}
              {profile.apiKeyMask && <span className="ml-1.5 font-mono">{profile.apiKeyMask}</span>}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <PasswordInput
            id={keyInputId}
            value={profile.apiKey}
            onChange={(e) => {
              onPatch({ apiKey: e.target.value, clearApiKey: false });
              onResetTest();
            }}
            placeholder={
              readOnly
                ? t('set.sharedKeyPlaceholder')
                : hasSavedKey
                  ? t('set.keySavedPlaceholder')
                  : 'sk-xxxxxxxx'
            }
            disabled={disabled}
            containerClassName="min-w-0 flex-1"
            className="font-mono"
          />
          {hasSavedKey && !profile.apiKey && !readOnly && (
            <Button
              size="sm"
              disabled={disabled}
              onClick={() => {
                onPatch({ apiKey: '', hasApiKey: false, apiKeyMask: '', clearApiKey: true });
                onResetTest(true);
              }}
              className="shrink-0"
            >
              {t('set.clearKey')}
            </Button>
          )}
        </div>
        {keyWarning}
      </div>

      <div className="space-y-1.5">
        <label htmlFor={modelsInputId} className={labelCls}>
          {t('modelName')}
        </label>
        <TagMultiSelect
          id={modelsInputId}
          ariaLabel={t('modelName')}
          value={profile.enabledModels || []}
          onChange={(vals) => {
            onPatch({
              enabledModels: vals,
              models: [...new Set([...(profile.models || []), ...vals])],
              model: vals.includes(profile.model) ? profile.model : vals[0] || '',
            });
            onResetTest(vals.length === 0);
          }}
          options={(profile.models || [])
            .filter((m) => !isNonChatModel(m) || (profile.enabledModels || []).includes(m))
            .map((m) => ({ value: m, label: m }))}
          onOpenChange={(open) => {
            if (open) onOpenModels?.();
          }}
          loading={modelsLoading}
          notFoundContent={modelsLoading ? t('set.fetchingModels') : undefined}
          placeholder={t('set.selectModels')}
          disabled={disabled}
        />
      </div>
    </>
  );
};
