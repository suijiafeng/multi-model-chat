import { Info, RefreshCw, Trash2 } from 'lucide-react';
import { USE_LOCAL_DATA } from '../../constants';
import type { ProviderPreset } from '../../constants/providerPresets';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';
import { isMissingRequiredApiKey } from '../../hooks/useAvailableModels';
import type { LlmProfile } from '../../types';
import { Button, Input, Popconfirm, SegmentedRadio } from '../ui';
import CompatSection from './CompatSection';
import { ProviderFields, TestConnection } from './ProviderFields';
import { toProfileProvider } from './settingsHelpers';

export interface ProviderEditorPaneProps {
  mode: 'direct' | 'backend';
  isOpen: boolean;
  profile: LlmProfile | null;
  preset?: ProviderPreset | null;
  canDelete: boolean;
  disabled?: boolean;
  loadError?: string;
  onRetryLoad?: () => void;
  testState: 'idle' | 'testing' | 'ok' | 'fail';
  testMessage: string;
  modelsLoading: boolean;
  onPatch: (patch: Partial<LlmProfile>) => void;
  onDelete: () => void;
  onResetTest: (clearMsg?: boolean) => void;
  onOpenModels: () => void;
  onTest: () => void;
}

const ProviderEditorPane = ({
  mode,
  isOpen,
  profile,
  preset = null,
  canDelete,
  disabled = false,
  loadError = '',
  onRetryLoad,
  testState,
  testMessage,
  modelsLoading,
  onPatch,
  onDelete,
  onResetTest,
  onOpenModels,
  onTest,
}: ProviderEditorPaneProps) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const labelCls = `block text-xs font-medium ${classes.mutedText}`;
  const successTextCls = classes.accentText;
  const errorTextCls = classes.dangerText;

  const renderLoadError = () =>
    loadError ? (
      <div
        role="alert"
        className={`flex flex-wrap items-center justify-between gap-2 rounded-[10px] border px-3 py-2 text-xs ${classes.errorNotice}`}
      >
        <span className="min-w-0 flex-1">{loadError}</span>
        {onRetryLoad && (
          <Button
            size="sm"
            icon={<RefreshCw size={13} strokeWidth={1.6} />}
            onClick={onRetryLoad}
          >
            {t('retry')}
          </Button>
        )}
      </div>
    ) : null;

  if (mode === 'backend' && !profile) {
    return renderLoadError();
  }

  if (!profile) return null;

  const isLocalOllama =
    mode === 'direct'
      ? profile.provider
        ? profile.provider === 'ollama'
        : profile.id === 'ollama' || profile.id === 'vendor-ollama'
      : profile.provider === 'ollama';

  const isAnthropic =
    mode === 'direct'
      ? profile.apiFormat === 'anthropic' || profile.provider === 'anthropic'
      : profile.provider === 'anthropic';

  const apiUrlPlaceholder =
    mode === 'direct'
      ? preset?.placeholder ||
        (isLocalOllama
          ? 'http://localhost:11434/v1'
          : isAnthropic
            ? 'https://api.anthropic.com/v1'
            : 'https://api.openai.com/v1')
      : isAnthropic
        ? 'https://api.anthropic.com/v1'
        : isLocalOllama
          ? 'http://localhost:11434'
          : 'https://api.openai.com/v1';

  const currentProtocol = isAnthropic ? 'anthropic' : isLocalOllama ? 'ollama' : 'custom';
  const isReadOnly = Boolean(profile.readOnly || profile.isShared);
  const fieldsDisabled = disabled || isReadOnly;
  const hasUrl = Boolean(profile.apiUrl?.trim());
  const hasModel = Boolean(profile.enabledModels?.length || profile.model?.trim());
  const missingKey = isMissingRequiredApiKey({
    apiUrl: profile.apiUrl,
    hasApiKey: Boolean(profile.hasApiKey && !profile.clearApiKey),
    apiKey: profile.apiKey,
    compat: profile.compat,
    isShared: Boolean(profile.isShared),
  });
  const testDisabledHint = disabled
    ? undefined
    : !hasUrl
      ? t('set.fillApiUrlFirst')
      : missingKey
        ? t('set.fillApiKeyFirst')
        : !hasModel
          ? t('set.selectModelBeforeTest')
          : undefined;

  return (
    <div className="space-y-4">
      {mode === 'backend' && renderLoadError()}

      {isReadOnly && (
        <div
          role="status"
          className={`flex items-start gap-2 rounded-[10px] border px-3 py-2 text-xs leading-5 ${classes.border} ${classes.panel} ${classes.mutedText}`}
        >
          <Info size={14} strokeWidth={1.6} className="mt-0.5 shrink-0" />
          <span>{t('set.sharedReadOnlyNotice')}</span>
        </div>
      )}

      <div className="space-y-3.5">
        <>
          <div className="flex items-center justify-between gap-2">
              <div className="flex-1 max-w-xs">
                <Input
                  aria-label={t('set.providerNamePlaceholder')}
                  value={profile.name}
                  onChange={(e) => onPatch({ name: e.target.value })}
                  placeholder={t('set.providerNamePlaceholder')}
                  disabled={fieldsDisabled}
                />
              </div>
              {canDelete && !isReadOnly && (
                <Popconfirm
                  title={t('set.deleteProviderConfirm', { name: profile.name })}
                  onConfirm={onDelete}
                  okText={t('delete')}
                  cancelText={t('cancel')}
                >
                  <button
                    type="button"
                    className={`inline-flex min-h-10 sm:min-h-9 items-center gap-1.5 rounded-[8px] px-2.5 text-xs font-medium transition-colors shrink-0 ${classes.focusRing} ${classes.dangerMenuItem}`}
                  >
                    <Trash2 size={13} strokeWidth={1.6} />
                    <span>{t('delete')}</span>
                  </button>
                </Popconfirm>
              )}
            </div>

            <div className="space-y-1.5">
              <label className={labelCls}>{t('set.apiFormatLabel')}</label>
              <SegmentedRadio
                ariaLabel={t('set.apiFormatLabel')}
                value={currentProtocol}
                onChange={(val) => {
                  if (mode === 'direct') {
                    if (val === 'anthropic') {
                      onPatch({ apiFormat: 'anthropic', provider: 'anthropic' });
                    } else if (val === 'ollama') {
                      onPatch({ apiFormat: '', provider: 'ollama' });
                    } else {
                      onPatch({ apiFormat: '', provider: 'custom' });
                    }
                  } else {
                    onPatch({ provider: toProfileProvider(val) });
                  }
                  onResetTest();
                }}
                disabled={fieldsDisabled}
                options={[
                  { value: 'custom', label: t('set.openaiCompatible') },
                  { value: 'anthropic', label: t('set.anthropicNative') },
                  { value: 'ollama', label: t('set.ollamaProvider') },
                ]}
              />
            </div>
        </>

        <ProviderFields
          profile={profile}
          onPatch={onPatch}
          onResetTest={onResetTest}
          apiUrlPlaceholder={apiUrlPlaceholder}
          keySavedLabel={mode === 'backend' ? t('set.keySavedOnServer') : undefined}
          readOnly={isReadOnly}
          keyWarning={
            mode === 'direct' &&
            !import.meta.env.DEV &&
            !USE_LOCAL_DATA && (
              <p className={`rounded-[10px] border px-3 py-2 text-xs leading-5 ${classes.warnNotice}`}>
                {t('set.directProdWarning')}
              </p>
            )
          }
          modelsLoading={modelsLoading}
          modelsEmptyHint={missingKey && hasUrl && !isReadOnly ? t('set.fillApiKeyToFetchModels') : undefined}
          onOpenModels={onOpenModels}
          disabled={fieldsDisabled}
        />

        <TestConnection
          onTest={onTest}
          state={testState}
          message={testMessage}
          disabled={!hasUrl || missingKey || !hasModel || disabled}
          disabledHint={testDisabledHint}
          successCls={successTextCls}
          errorCls={errorTextCls}
        />

        {!isLocalOllama && !isReadOnly && (
          <CompatSection
            profile={profile}
            profileKey={`${mode === 'direct' ? 'custom' : 'backend'}:${profile.id}`}
            isOpen={isOpen}
            resetSignal={mode === 'backend' ? disabled : false}
            onPatch={onPatch}
            disabled={fieldsDisabled}
          />
        )}
      </div>
    </div>
  );
};

export default ProviderEditorPane;
