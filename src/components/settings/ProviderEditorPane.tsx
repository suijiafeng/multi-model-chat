import { Trash2 } from 'lucide-react';
import { USE_LOCAL_DATA } from '../../constants';
import type { ProviderPreset } from '../../constants/providerPresets';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';
import type { LlmProfile } from '../../types';
import { Input, Popconfirm, SegmentedRadio, Select } from '../ui';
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
  testState,
  testMessage,
  modelsLoading,
  onPatch,
  onDelete,
  onResetTest,
  onOpenModels,
  onTest,
}: ProviderEditorPaneProps) => {
  const { isDark, classes } = useTheme();
  const { t } = useLanguage();
  const labelCls = `block text-xs font-medium ${classes.mutedText}`;
  const successTextCls = classes.accentText;
  const errorTextCls = isDark ? 'text-red-400' : 'text-red-600';

  if (mode === 'backend' && !profile) {
    return loadError ? (
      <div role="alert" className={`text-sm ${errorTextCls}`}>
        {loadError}
      </div>
    ) : null;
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

  return (
    <div className="space-y-4">
      {mode === 'backend' && loadError && (
        <div role="alert" className={`text-sm ${errorTextCls}`}>
          {loadError}
        </div>
      )}

      <div className="space-y-3.5">
        {mode === 'direct' && !preset && (
          <div className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
            <Input
              aria-label={t('set.providerNamePlaceholder')}
              value={profile.name}
              onChange={(e) => onPatch({ name: e.target.value })}
              placeholder={t('set.providerNamePlaceholder')}
            />
            <Popconfirm
              title={t('set.deleteProviderConfirm', { name: profile.name })}
              onConfirm={onDelete}
              okText={t('delete')}
              cancelText={t('cancel')}
            >
              <button
                type="button"
                className={`sm:order-last inline-flex min-h-10 sm:min-h-9 items-center justify-center gap-1 rounded-[8px] px-1 text-xs ${classes.focusRing} ${errorTextCls}`}
              >
                <Trash2 size={13} strokeWidth={1.6} /> {t('delete')}
              </button>
            </Popconfirm>
            <Select
              aria-label={t('set.apiFormatLabel')}
              value={isAnthropic ? 'anthropic' : isLocalOllama ? 'ollama' : 'openai'}
              onChange={(val) => {
                if (val === 'anthropic') {
                  onPatch({ apiFormat: 'anthropic', provider: 'anthropic' });
                } else if (val === 'ollama') {
                  onPatch({ apiFormat: '', provider: 'ollama' });
                } else {
                  onPatch({ apiFormat: '', provider: 'custom' });
                }
              }}
              wrapperClassName="max-sm:col-span-2 w-full"
              options={[
                { value: 'openai', label: t('set.openaiCompatible') },
                { value: 'anthropic', label: t('set.anthropicNative') },
                { value: 'ollama', label: t('set.ollamaProvider') },
              ]}
            />
          </div>
        )}

        {mode === 'backend' && (
          <>
            <div className="flex items-center justify-between gap-2">
              <div className="flex-1 max-w-xs">
                <Input
                  aria-label={t('set.providerNamePlaceholder')}
                  value={profile.name}
                  onChange={(e) => onPatch({ name: e.target.value })}
                  placeholder={t('set.providerNamePlaceholder')}
                  disabled={disabled}
                />
              </div>
              {canDelete && (
                <Popconfirm
                  title={t('set.deleteProviderConfirm', { name: profile.name })}
                  onConfirm={onDelete}
                  okText={t('delete')}
                  cancelText={t('cancel')}
                >
                  <button
                    type="button"
                    className={`inline-flex min-h-9 items-center gap-1 rounded-[8px] px-1 text-xs shrink-0 ${classes.focusRing} ${errorTextCls}`}
                  >
                    <Trash2 size={13} strokeWidth={1.6} /> {t('delete')}
                  </button>
                </Popconfirm>
              )}
            </div>

            <div className="space-y-1.5">
              <label className={labelCls}>{t('set.apiFormatLabel')}</label>
              <SegmentedRadio
                ariaLabel={t('set.apiFormatLabel')}
                value={profile.provider || 'custom'}
                onChange={(val) => {
                  onPatch({ provider: toProfileProvider(val) });
                  onResetTest();
                }}
                disabled={disabled}
                options={[
                  { value: 'custom', label: t('set.openaiCompatible') },
                  { value: 'anthropic', label: t('set.anthropicNative') },
                  { value: 'ollama', label: t('set.ollamaProvider') },
                ]}
              />
            </div>
          </>
        )}

        <ProviderFields
          profile={profile}
          onPatch={onPatch}
          onResetTest={onResetTest}
          apiUrlPlaceholder={apiUrlPlaceholder}
          keySavedLabel={mode === 'backend' ? t('set.keySavedOnServer') : undefined}
          keyWarning={
            mode === 'direct' &&
            !import.meta.env.DEV &&
            !USE_LOCAL_DATA && (
              <p className={`text-[11px] leading-relaxed ${isDark ? 'text-amber-300/90' : 'text-amber-700'}`}>
                {t('set.directProdWarning')}
              </p>
            )
          }
          modelsLoading={modelsLoading}
          onOpenModels={onOpenModels}
          disabled={disabled}
        />

        <TestConnection
          onTest={onTest}
          state={testState}
          message={testMessage}
          disabled={!profile.apiUrl?.trim() || disabled}
          successCls={successTextCls}
          errorCls={errorTextCls}
        />

        {!isLocalOllama && (
          <CompatSection
            profile={profile}
            profileKey={`${mode === 'direct' ? 'custom' : 'backend'}:${profile.id}`}
            isOpen={isOpen}
            resetSignal={mode === 'backend' ? disabled : false}
            onPatch={onPatch}
            disabled={disabled}
          />
        )}
      </div>
    </div>
  );
};

export default ProviderEditorPane;
