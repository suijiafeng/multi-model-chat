import { InputNumber, Select, Switch } from 'antd';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';

const GenerationParamsPane = ({
  contextTokens,
  setContextTokens,
  think,
  setThink,
  reasoningEffort,
  setReasoningEffort,
  temperature,
  setTemperature,
  topP,
  setTopP,
  maxTokens,
  setMaxTokens,
  disabled,
  dropdownPopupClass,
}) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const labelCls = `block text-xs font-medium ${classes.mutedText}`;
  const helpTextCls = `text-xs leading-relaxed ${classes.mutedText}`;

  return (
    <div className={`divide-y ${classes.divide} ${disabled ? 'opacity-50' : ''}`}>
      <div className="pb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-medium">{t('set.contextBudget')}</div>
          <div className={`text-xs mt-0.5 ${classes.mutedText}`}>1,000 – 200,000 tokens</div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <InputNumber
            value={contextTokens}
            onChange={(v) => setContextTokens(v)}
            min={1000}
            max={200000}
            step={1000}
            size="small"
            disabled={disabled}
            className="w-24 tabular-nums"
          />
          {[4000, 8000, 32000, 128000].map((preset) => (
            <button
              key={preset}
              type="button"
              disabled={disabled}
              onClick={() => setContextTokens(preset)}
              className={`h-7 rounded-lg border px-2 text-xs font-mono transition-colors ${classes.border} ${
                contextTokens === preset
                  ? classes.accentSoft
                  : `${classes.mutedText} ${classes.buttonHover}`
              }`}
            >
              {preset / 1000}K
            </button>
          ))}
        </div>
      </div>

      <div className="py-4 flex items-center justify-between gap-4">
        <span className="text-sm font-medium">{t('set.showThinking')}</span>
        <Switch checked={think} onChange={setThink} disabled={disabled} />
      </div>

      <div className="py-4 flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm font-medium">{t('set.reasoningEffort')}</span>
        <Select
          size="small"
          value={reasoningEffort}
          onChange={(v) => setReasoningEffort(v)}
          disabled={disabled || !think}
          className="w-24"
          classNames={{ popup: { root: dropdownPopupClass } }}
          options={[
            { value: 'low', label: t('set.effortLow') },
            { value: 'medium', label: t('set.effortMedium') },
            { value: 'high', label: t('set.effortHigh') },
          ]}
        />
      </div>

      <div className="pt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="space-y-1.5">
          <span className={labelCls}>{t('set.temperature')}</span>
          <InputNumber
            value={temperature}
            onChange={(v) => setTemperature(v)}
            min={0}
            max={2}
            step={0.1}
            size="small"
            placeholder={t('set.defaultPlaceholder')}
            disabled={disabled}
            className="w-full tabular-nums"
          />
        </div>
        <div className="space-y-1.5">
          <span className={labelCls}>{t('set.topP')}</span>
          <InputNumber
            value={topP}
            onChange={(v) => setTopP(v)}
            min={0}
            max={1}
            step={0.05}
            size="small"
            placeholder={t('set.defaultPlaceholder')}
            disabled={disabled}
            className="w-full tabular-nums"
          />
        </div>
        <div className="space-y-1.5">
          <span className={labelCls}>{t('set.maxTokens')}</span>
          <InputNumber
            value={maxTokens}
            onChange={(v) => setMaxTokens(v)}
            min={64}
            max={128000}
            step={256}
            size="small"
            placeholder={t('set.defaultPlaceholder')}
            disabled={disabled}
            className="w-full tabular-nums"
          />
        </div>
      </div>

      {disabled && <p className={`${helpTextCls} pt-3`}>{t('demoParamsDisabled')}</p>}
    </div>
  );
};

export default GenerationParamsPane;
