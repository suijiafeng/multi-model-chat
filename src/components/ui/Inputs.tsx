import { useState, type InputHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: 'sm' | 'md';
  status?: 'error';
}

export const Input = ({
  size = 'md',
  status,
  className = '',
  ...props
}: InputProps) => {
  const { classes } = useTheme();
  const sizeClass = size === 'sm' ? 'h-8 max-sm:h-10 px-2.5 text-xs' : 'h-9 max-sm:h-10 px-3 text-sm';
  const statusClass = status === 'error' ? 'border-[#9e3528] dark:border-[#e58f82]' : '';
  return (
    <input
      className={`w-full rounded-[8px] border outline-none max-sm:text-[16px] disabled:cursor-not-allowed disabled:opacity-50 ${classes.input} ${classes.focusRing} ${classes.themeTransition} ${sizeClass} ${statusClass} ${className}`}
      {...props}
    />
  );
};

export interface PasswordInputProps extends Omit<InputProps, 'type'> {
  containerClassName?: string;
}

export const PasswordInput = ({
  className = '',
  containerClassName = '',
  disabled,
  ...props
}: PasswordInputProps) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const [visible, setVisible] = useState(false);

  return (
    <div className={`relative ${containerClassName}`}>
      <Input
        type={visible ? 'text' : 'password'}
        disabled={disabled}
        className={`pr-10 max-sm:pr-11 ${className}`}
        {...props}
      />
      <button
        type="button"
        disabled={disabled}
        aria-label={visible ? t('hidePassword') : t('showPassword')}
        title={visible ? t('hidePassword') : t('showPassword')}
        onClick={() => setVisible((v) => !v)}
        className={`absolute right-1 max-sm:right-0.5 top-1/2 -translate-y-1/2 inline-flex h-7 w-7 max-sm:h-10 max-sm:w-10 items-center justify-center rounded-[6px] transition-colors disabled:opacity-40 ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
      >
        {visible ? <EyeOff size={15} strokeWidth={1.6} /> : <Eye size={15} strokeWidth={1.6} />}
      </button>
    </div>
  );
};

export interface NumberInputProps {
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  size?: 'sm' | 'md';
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  ariaLabel?: string;
}

export const NumberInput = ({
  value,
  onChange,
  min,
  max,
  step = 1,
  size = 'md',
  placeholder,
  disabled,
  className = '',
  id,
  ariaLabel,
}: NumberInputProps) => {
  const [draft, setDraft] = useState<string | null>(null);
  const displayValue =
    draft !== null ? draft : value === null || Number.isNaN(value) ? '' : String(value);

  const handleFocus = () => {
    setDraft(value === null || Number.isNaN(value) ? '' : String(value));
  };

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const raw = event.target.value;
    setDraft(raw);
    if (raw.trim() === '') {
      onChange(null);
      return;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    onChange(parsed);
  };

  const handleBlur = () => {
    setDraft(null);
    if (value === null || Number.isNaN(value)) return;
    let next = value;
    if (typeof min === 'number' && next < min) next = min;
    if (typeof max === 'number' && next > max) next = max;
    if (next !== value) onChange(next);
  };

  return (
    <Input
      id={id}
      type="number"
      size={size}
      value={displayValue}
      onFocus={handleFocus}
      onChange={handleChange}
      onBlur={handleBlur}
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      disabled={disabled}
      aria-label={ariaLabel}
      className={`tabular-nums ${className}`}
    />
  );
};
