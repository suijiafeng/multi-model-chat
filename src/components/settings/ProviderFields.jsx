import { useId } from 'react';
import { Button, Input, Select } from 'antd';
import { CheckCircle2, Loader2, XCircle, Zap } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';

// "测试连接"按钮 + 结果文案（custom / backend 两个分区共用）
export const TestConnection = ({
  onTest,
  state,
  message: msg,
  disabled,
  successCls,
  errorCls,
}) => {
  const { isDark, classes } = useTheme();
  const { t } = useLanguage();
  return (
    <div className="flex flex-row-reverse items-center gap-3 flex-wrap">
      <Button
        size="small"
        onClick={onTest}
        disabled={disabled || state === 'testing'}
        icon={
          state === 'testing' ? (
            <Loader2 size={14} strokeWidth={1.6} className="animate-spin inline" />
          ) : state === 'ok' ? (
            <CheckCircle2 size={15} strokeWidth={1.6} className={`inline ${classes.accentText}`} />
          ) : state === 'fail' ? (
            <XCircle size={15} strokeWidth={1.6} className="inline text-red-600" />
          ) : (
            <Zap size={14} strokeWidth={1.6} className="inline" />
          )
        }
        className={`flex items-center gap-1.5 rounded-[8px] ${classes.themeTransition} ${
          isDark
            ? 'bg-[#191816] text-[#f3efe7] border-[rgba(243,239,231,0.14)] hover:bg-[#22201d]'
            : 'border-[rgba(31,29,26,0.14)] text-[#1f1d1a]'
        }`}
      >
        {state === 'testing' ? t('set.testing') : t('set.testConnection')}
      </Button>
      {msg && (
        <p role="status" className={`min-w-0 break-words text-xs ${state === 'ok' ? successCls : errorCls}`}>
          {msg}
        </p>
      )}
    </div>
  );
};

// 服务商基础表单字段（API URL / API Key / 模型多选），供直连与服务端托管共用
export const ProviderFields = ({
  profile,
  onPatch,
  onResetTest,
  apiUrlPlaceholder,
  keySavedLabel,
  keyWarning,
  modelsLoading,
  onOpenModels,
  disabled = false,
  dropdownPopupClass,
}) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const keyInputId = useId();
  const hasSavedKey = profile.hasApiKey && !profile.clearApiKey;
  const labelCls = `block text-xs font-medium ${classes.mutedText}`;
  const inputCls = `text-sm tabular-nums ${classes.themeTransition} ${classes.input}`;

  return (
    <>
      <div className="space-y-1.5">
        <label className={labelCls}>{t('apiUrl')}</label>
        <Input
          value={profile.apiUrl}
          onChange={(e) => {
            onPatch({ apiUrl: e.target.value });
            onResetTest();
          }}
          placeholder={apiUrlPlaceholder}
          disabled={disabled}
          className={inputCls}
        />
      </div>

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <label htmlFor={keyInputId} className={labelCls}>{t('apiKey')}</label>
          {hasSavedKey && !profile.apiKey && (
            <span className={`text-xs ${classes.mutedText}`}>
              {keySavedLabel || t('set.saved')}
              {profile.apiKeyMask && <span className="ml-1.5 font-mono">{profile.apiKeyMask}</span>}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Input.Password
            id={keyInputId}
            value={profile.apiKey}
            onChange={(e) => {
              onPatch({ apiKey: e.target.value, clearApiKey: false });
              onResetTest();
            }}
            placeholder={hasSavedKey ? t('set.keySavedPlaceholder') : 'sk-xxxxxxxx'}
            disabled={disabled}
            className={`min-w-0 flex-1 ${inputCls}`}
          />
          {hasSavedKey && !profile.apiKey && (
            <Button
              size="small"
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
        <label className={labelCls}>{t('modelName')}</label>
        <Select
          mode="tags"
          value={profile.enabledModels || []}
          onChange={(vals) => {
            onPatch({
              enabledModels: vals,
              models: [...new Set([...(profile.models || []), ...vals])],
              model: vals.includes(profile.model) ? profile.model : vals[0] || '',
            });
          }}
          options={(profile.models || []).map((m) => ({ value: m, label: m }))}
          onOpenChange={(open) => {
            if (open) onOpenModels?.();
          }}
          loading={modelsLoading}
          notFoundContent={modelsLoading ? t('set.fetchingModels') : undefined}
          placeholder={t('set.selectModels')}
          disabled={disabled}
          className={`w-full ${inputCls}`}
          classNames={{ popup: { root: dropdownPopupClass } }}
          showSearch
          maxTagCount="responsive"
          allowClear
          tokenSeparators={[',']}
        />
      </div>
    </>
  );
};
