import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';
import type { ReasoningEffort } from '../../types';
import { NumberInput, Select, Switch } from '../ui';

export interface GenerationParamsPaneProps {
  contextTokens: number;
  setContextTokens: (value: number) => void;
  autoCompress?: boolean;
  setAutoCompress?: (value: boolean) => void;
  compressThreshold?: number;
  setCompressThreshold?: (value: number) => void;
  think: boolean;
  setThink: (value: boolean) => void;
  reasoningEffort: ReasoningEffort;
  setReasoningEffort: (value: ReasoningEffort) => void;
  temperature: number | null;
  setTemperature: (value: number | null) => void;
  topP: number | null;
  setTopP: (value: number | null) => void;
  maxTokens: number | null;
  setMaxTokens: (value: number | null) => void;
  disabled?: boolean;
}

const GenerationParamsPane = ({
  contextTokens,
  setContextTokens,
  autoCompress = false,
  setAutoCompress,
  compressThreshold = 0.8,
  setCompressThreshold,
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
}: GenerationParamsPaneProps) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const labelCls = `block text-xs font-medium ${classes.mutedText}`;
  const helpTextCls = `text-xs leading-relaxed ${classes.mutedText}`;

  return (
    <div className={`divide-y ${classes.divide}`}>
      {disabled && <p className={`${helpTextCls} pb-3`}>{t('demoParamsDisabled')}</p>}
      <div className={`pb-4 flex flex-wrap items-center justify-between gap-3 ${disabled ? 'pt-4' : ''}`}>
        <div>
          <div className="text-sm font-medium">{t('set.contextBudget')}</div>
          <div className={`text-xs mt-0.5 ${classes.mutedText}`}>1,000 – 200,000 tokens</div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="w-24 max-[359px]:w-[72px]">
            <NumberInput
              ariaLabel={t('set.contextBudget')}
              value={contextTokens}
              onChange={(v) => setContextTokens(v ?? 8000)}
              min={1000}
              max={200000}
              step={1000}
              size="sm"
              disabled={disabled}
            />
          </div>
          {[4000, 8000, 32000, 128000].map((preset) => (
            <button
              key={preset}
              type="button"
              disabled={disabled}
              onClick={() => setContextTokens(preset)}
              className={`h-10 min-w-10 sm:h-7 sm:min-w-0 rounded-[8px] border px-2 text-xs font-mono transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${classes.border} ${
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

      {setAutoCompress && (
        <div className="py-4 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium">{t('set.autoCompress')}</div>
              <div className={`text-xs mt-0.5 ${classes.mutedText}`}>{t('set.autoCompressHint')}</div>
            </div>
            <Switch
              ariaLabel={t('set.autoCompress')}
              checked={Boolean(autoCompress)}
              onChange={setAutoCompress}
              disabled={disabled}
            />
          </div>
          {autoCompress && setCompressThreshold && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={labelCls}>{t('set.compressThreshold')}</span>
              <div className="flex items-center gap-1.5">
                {[0.65, 0.8, 0.9].map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    disabled={disabled}
                    onClick={() => setCompressThreshold(ratio)}
                    className={`h-10 sm:h-7 rounded-[8px] border px-2.5 text-xs font-mono tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${classes.border} ${
                      Math.abs((compressThreshold ?? 0.8) - ratio) < 0.01
                        ? classes.accentSoft
                        : `${classes.mutedText} ${classes.buttonHover}`
                    }`}
                  >
                    {Math.round(ratio * 100)}%
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="py-4 flex items-center justify-between gap-4">
        <span className="text-sm font-medium">{t('set.showThinking')}</span>
        <Switch
          ariaLabel={t('set.showThinking')}
          checked={think}
          onChange={setThink}
          disabled={disabled}
        />
      </div>

      <div className="py-4 flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm font-medium">{t('set.reasoningEffort')}</span>
        <Select
          size="sm"
          aria-label={t('set.reasoningEffort')}
          value={reasoningEffort}
          onChange={(v) => {
            if (v === 'low' || v === 'medium' || v === 'high') setReasoningEffort(v);
          }}
          disabled={disabled || !think}
          wrapperClassName="w-28"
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
          <NumberInput
            ariaLabel={t('set.temperature')}
            value={temperature}
            onChange={setTemperature}
            min={0}
            max={2}
            step={0.1}
            size="sm"
            placeholder={t('set.defaultPlaceholder')}
            disabled={disabled}
          />
        </div>
        <div className="space-y-1.5">
          <span className={labelCls}>{t('set.topP')}</span>
          <NumberInput
            ariaLabel={t('set.topP')}
            value={topP}
            onChange={setTopP}
            min={0}
            max={1}
            step={0.05}
            size="sm"
            placeholder={t('set.defaultPlaceholder')}
            disabled={disabled}
          />
        </div>
        <div className="space-y-1.5">
          <span className={labelCls}>{t('set.maxTokens')}</span>
          <NumberInput
            ariaLabel={t('set.maxTokens')}
            value={maxTokens}
            onChange={setMaxTokens}
            min={64}
            max={128000}
            step={256}
            size="sm"
            placeholder={t('set.defaultPlaceholder')}
            disabled={disabled}
          />
        </div>
      </div>
    </div>
  );
};

export default GenerationParamsPane;
