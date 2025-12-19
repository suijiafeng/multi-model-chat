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
    <>
      <Button
        size="small"
        onClick={onTest}
        disabled={disabled || state === 'testing'}
        icon={
          state === 'testing' ? (
            <Loader2 size={14} strokeWidth={1.6} className="animate-spin inline" />
          ) : state === 'ok' ? (
            <CheckCircle2 size={15} strokeWidth={1.6} className="inline text-emerald-600" />
          ) : state === 'fail' ? (
            <XCircle size={15} strokeWidth={1.6} className="inline text-red-600" />
          ) : (
            <Zap size={14} strokeWidth={1.6} className="inline" />
          )
        }
        className={`flex items-center gap-1.5 rounded-[10px] ${classes.themeTransition} ${
          isDark
            ? 'bg-[#1e1e1c] text-[#f4f3ef] border-[rgba(244,243,239,0.11)] hover:bg-[#252522]'
            : 'border-[rgba(24,24,22,0.10)] text-[#181816]'
        }`}
      >
        {state === 'testing' ? t('set.testing') : t('set.testConnection')}
      </Button>
      {msg && <p className={`text-xs ${state === 'ok' ? successCls : errorCls}`}>{msg}</p>}
    </>
  );
};

// 服务商基础表单字段（API URL / API Key / 模型多选），供直连与服务端托管共用
export const ProviderFields = ({
  profile,
  onPatch,
  onResetTest,
  apiUrlPlaceholder,
  keySavedFallbackKey,
  keyWarning,
  modelsPlaceholder,
  modelsLoading,
  onOpenModels,
  modelsHint,
  disabled = false,
  dropdownPopupClass,
}) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const labelCls = `block text-xs font-medium ${classes.mutedText}`;
  const helpTextCls = `text-xs leading-relaxed ${classes.mutedText}`;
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
        <label className={labelCls}>{t('apiKey')}</label>
        <div className="flex items-center gap-2">
          <Input.Password
            value={profile.apiKey}
            onChange={(e) => {
              onPatch({ apiKey: e.target.value, clearApiKey: false });
              onResetTest();
            }}
            placeholder={
              profile.hasApiKey
                ? profile.apiKeyMask
                  ? t('set.keySavedMaskedPlaceholder', { mask: profile.apiKeyMask })
                  : t(keySavedFallbackKey)
                : 'sk-xxxxxxxx'
            }
            disabled={disabled}
            className={`flex-1 ${inputCls}`}
          />
          {profile.hasApiKey && !profile.clearApiKey && !profile.apiKey && (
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
          placeholder={modelsPlaceholder}
          disabled={disabled}
          className={`w-full ${inputCls}`}
          classNames={{ popup: { root: dropdownPopupClass } }}
          showSearch
          maxTagCount="responsive"
          allowClear
          tokenSeparators={[',']}
        />
        {modelsHint && <p className={helpTextCls}>{modelsHint}</p>}
      </div>
    </>
  );
};
