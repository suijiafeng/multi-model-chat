import { useId, type SelectHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange' | 'size'> {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  size?: 'sm' | 'md';
  wrapperClassName?: string;
}

export const Select = ({
  value,
  onChange,
  options,
  size = 'md',
  disabled,
  className = '',
  wrapperClassName = '',
  ...props
}: SelectProps) => {
  const { classes } = useTheme();
  const sizeClass = size === 'sm' ? 'h-8 max-sm:h-10 pl-2.5 pr-8 text-xs' : 'h-9 max-sm:h-10 pl-3 pr-8 text-sm';

  return (
    <div className={`relative ${wrapperClassName}`}>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        className={`lr-select w-full cursor-pointer rounded-[8px] border outline-none max-sm:text-[16px] disabled:cursor-not-allowed disabled:opacity-50 ${classes.input} ${classes.focusRing} ${classes.themeTransition} ${sizeClass} ${className}`}
        {...props}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value} disabled={opt.disabled}>
            {opt.label}
          </option>
        ))}
      </select>
      <ChevronDown
        size={14}
        strokeWidth={1.6}
        aria-hidden="true"
        className={`lr-select-caret pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 ${classes.mutedText}`}
      />
    </div>
  );
};

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  ariaLabel?: string;
}

export const Switch = ({
  checked,
  onChange,
  disabled = false,
  id,
  ariaLabel,
}: SwitchProps) => {
  return (
    <input
      id={id}
      type="checkbox"
      role="switch"
      checked={checked}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(event) => onChange(event.target.checked)}
      className="lr-switch"
      {...({ switch: '' } as Record<string, string>)}
    />
  );
};

export interface SegmentedRadioOption {
  value: string;
  label: string;
}

export interface SegmentedRadioProps {
  value: string;
  onChange: (value: string) => void;
  options: SegmentedRadioOption[];
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

export const SegmentedRadio = ({
  value,
  onChange,
  options,
  disabled = false,
  ariaLabel,
  className = '',
}: SegmentedRadioProps) => {
  const { isDark, classes } = useTheme();
  const groupName = useId();

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      style={{ gridTemplateColumns: `repeat(${Math.max(1, options.length)}, minmax(0, 1fr))` }}
      className={`grid gap-2 w-full ${className}`}
    >
      {options.map((opt) => {
        const checked = value === opt.value;
        return (
          <label
            key={opt.value}
            className={`lr-segmented-option flex min-h-9 max-sm:min-h-10 cursor-pointer items-center justify-center rounded-[8px] border px-2 py-1.5 text-center text-xs sm:text-sm font-medium transition-colors duration-150 ease-out ${
              disabled ? 'cursor-not-allowed opacity-50' : ''
            } ${
              checked
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[color:var(--accent)]'
                : isDark
                  ? 'border-[rgba(243,239,231,0.14)] bg-[#191816] text-[#e3dfd6] hover:border-[rgba(243,239,231,0.24)] hover:text-[#f3efe7]'
                  : 'border-[rgba(31,29,26,0.14)] bg-[#fdfcf8] text-[#2e2b27] hover:border-[rgba(31,29,26,0.24)] hover:text-[#1f1d1a]'
            } ${classes.focusRing}`}
          >
            <input
              type="radio"
              name={groupName}
              value={opt.value}
              checked={checked}
              disabled={disabled}
              onChange={() => onChange(opt.value)}
              className="sr-only"
            />
            <span className="truncate">{opt.label}</span>
          </label>
        );
      })}
    </div>
  );
};
