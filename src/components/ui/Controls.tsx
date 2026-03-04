import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { ChevronDown, Eye, EyeOff, Loader2, X } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';
import { shouldDismissOnEscape, shouldSubmitOnEnter } from '../../utils/ime';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
  size?: 'sm' | 'md';
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'default',
    size = 'md',
    loading = false,
    icon,
    disabled,
    className = '',
    children,
    type = 'button',
    ...props
  },
  ref
) {
  const { isDark, classes } = useTheme();
  const isDisabled = Boolean(disabled || loading);

  const sizeClass =
    size === 'sm'
      ? 'min-h-8 max-sm:min-h-10 px-2.5 text-xs gap-1.5 rounded-[8px]'
      : 'min-h-9 max-sm:min-h-10 px-3.5 text-sm gap-2 rounded-[8px]';

  const variantClass =
    variant === 'primary'
      ? isDark
        ? 'border border-[#ece7dc] bg-[#ece7dc] text-[#191816] hover:bg-[#f5f1e8] disabled:bg-[#22201d] disabled:border-[rgba(243,239,231,0.08)] disabled:text-[rgba(243,239,231,0.35)]'
        : 'border border-[#1f1d1a] bg-[#1f1d1a] text-[#f7f5f0] hover:bg-[#322f2a] disabled:opacity-45'
      : variant === 'danger'
        ? isDark
          ? 'border border-[#c04a3b] bg-[#c04a3b] text-[#f7f5f0] hover:bg-[#cf594a] disabled:opacity-45'
          : 'border border-[#9e3528] bg-[#9e3528] text-[#f7f5f0] hover:bg-[#872c20] disabled:opacity-45'
        : variant === 'ghost'
          ? `border border-transparent bg-transparent ${classes.mutedText} ${classes.buttonHover} disabled:opacity-45`
          : isDark
            ? 'border border-[rgba(243,239,231,0.14)] bg-[#191816] text-[#e3dfd6] hover:bg-[#22201d] hover:text-[#f3efe7] hover:border-[rgba(243,239,231,0.24)] disabled:text-[#857f74] disabled:border-[rgba(243,239,231,0.08)]'
            : 'border border-[rgba(31,29,26,0.14)] bg-[#f7f5f0] text-[#2e2b27] hover:bg-[#efeae1] hover:text-[#1f1d1a] hover:border-[rgba(31,29,26,0.24)] disabled:opacity-50';

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      className={`inline-flex items-center justify-center font-medium transition-colors duration-150 ease-out disabled:cursor-not-allowed ${classes.focusRing} ${sizeClass} ${variantClass} ${className}`}
      {...props}
    >
      {loading ? <Loader2 size={14} strokeWidth={1.7} className="animate-spin shrink-0" /> : icon}
      {children}
    </button>
  );
});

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
  const statusClass =
    status === 'error'
      ? 'border-[#9e3528] dark:border-[#e58f82]'
      : '';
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
        className={`pr-10 ${className}`}
        {...props}
      />
      <button
        type="button"
        disabled={disabled}
        aria-label={visible ? t('hidePassword') : t('showPassword')}
        onClick={() => setVisible((v) => !v)}
        className={`absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-7 w-7 max-sm:h-8 max-sm:w-8 items-center justify-center rounded-[6px] transition-colors disabled:opacity-40 ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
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

export interface TagMultiSelectProps {
  value: string[];
  onChange: (values: string[]) => void;
  options: SelectOption[];
  onOpenChange?: (open: boolean) => void;
  loading?: boolean;
  notFoundContent?: ReactNode;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  ariaLabel?: string;
}

export const TagMultiSelect = ({
  value,
  onChange,
  options,
  onOpenChange,
  loading = false,
  notFoundContent,
  placeholder,
  disabled = false,
  className = '',
  id,
  ariaLabel,
}: TagMultiSelectProps) => {
  const { isDark, classes } = useTheme();
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const listId = useId();

  const setOpenState = (next: boolean) => {
    setOpen((prev) => {
      if (prev !== next) onOpenChangeRef.current?.(next);
      return next;
    });
  };

  useEffect(() => {
    if (!open) return;
    listRef.current?.scrollIntoView({ block: 'nearest' });

    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen((prev) => {
          if (prev) onOpenChangeRef.current?.(false);
          return false;
        });
      }
    };
    const handleCaptureEscape = (event: KeyboardEvent) => {
      if (!shouldDismissOnEscape(event)) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen((prev) => {
        if (prev) onOpenChangeRef.current?.(false);
        return false;
      });
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleCaptureEscape, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleCaptureEscape, true);
    };
  }, [open]);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredOptions = options.filter((opt) => {
    if (!normalizedQuery) return true;
    return (
      opt.label.toLowerCase().includes(normalizedQuery) ||
      opt.value.toLowerCase().includes(normalizedQuery)
    );
  });

  const canCreateCustom =
    Boolean(query.trim()) &&
    !options.some((opt) => opt.value.toLowerCase() === normalizedQuery) &&
    !value.some((v) => v.toLowerCase() === normalizedQuery);

  const visibleEntries: Array<{ value: string; label: string; isNew?: boolean }> = [
    ...(canCreateCustom ? [{ value: query.trim(), label: query.trim(), isNew: true }] : []),
    ...filteredOptions.map((opt) => ({ value: opt.value, label: opt.label })),
  ];
  const clampedActiveIndex =
    visibleEntries.length > 0 ? Math.min(activeIndex, visibleEntries.length - 1) : 0;
  const activeOptionId =
    open && !disabled && !loading && visibleEntries.length > 0
      ? `${listId}-opt-${clampedActiveIndex}`
      : undefined;

  const addValues = (rawTokens: string[]) => {
    const clean = rawTokens.map((item) => item.trim()).filter(Boolean);
    if (!clean.length) return;
    const next = [...new Set([...value, ...clean])];
    onChange(next);
  };

  const toggleValue = (token: string) => {
    if (value.includes(token)) {
      onChange(value.filter((item) => item !== token));
    } else {
      onChange([...value, token]);
    }
  };

  const removeValue = (token: string) => {
    onChange(value.filter((item) => item !== token));
  };

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const nextVal = event.target.value;
    if (nextVal.includes(',')) {
      const parts = nextVal.split(',');
      const trailing = parts.pop() ?? '';
      addValues(parts);
      setQuery(trailing);
      setActiveIndex(0);
      return;
    }
    setQuery(nextVal);
    setActiveIndex(0);
    if (!open) setOpenState(true);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        setOpenState(true);
      } else if (visibleEntries.length > 0) {
        setActiveIndex((prev) => (prev + 1) % visibleEntries.length);
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (open && visibleEntries.length > 0) {
        setActiveIndex((prev) => (prev - 1 + visibleEntries.length) % visibleEntries.length);
      }
      return;
    }
    if (event.key === 'Enter') {
      if (!shouldSubmitOnEnter(event)) return;
      event.preventDefault();
      if (open && visibleEntries[clampedActiveIndex]) {
        const picked = visibleEntries[clampedActiveIndex];
        if (picked.isNew) {
          addValues([picked.value]);
          setQuery('');
        } else {
          toggleValue(picked.value);
          setQuery('');
        }
      } else if (query.trim()) {
        addValues([query]);
        setQuery('');
      }
      return;
    }
    if (event.key === 'Backspace' && !query && value.length > 0) {
      removeValue(value[value.length - 1]);
    }
  };

  const chipClass = isDark
    ? 'bg-[rgba(243,239,231,0.08)] border-[rgba(243,239,231,0.14)] text-[#f3efe7]'
    : 'bg-[#e9e3d8] border-[rgba(31,29,26,0.12)] text-[#1f1d1a]';

  const dropdownClass = isDark
    ? 'bg-[#252320] text-[#e3dfd6] border-[rgba(243,239,231,0.14)] shadow-[0_12px_28px_-6px_rgba(0,0,0,0.52)]'
    : 'bg-[#fdfcf8] text-[#1f1d1a] border-[rgba(31,29,26,0.12)] shadow-[0_10px_24px_-6px_rgba(31,29,26,0.14)]';

  return (
    <div ref={rootRef} className="relative">
      <div
        onClick={() => {
          if (disabled) return;
          inputRef.current?.focus();
          setOpenState(true);
        }}
        className={`flex min-h-9 max-sm:min-h-10 w-full flex-wrap items-center gap-1 rounded-[8px] border px-2 py-1 ${
          disabled ? 'cursor-not-allowed opacity-50' : 'cursor-text'
        } ${classes.input} ${classes.themeTransition} ${open ? 'border-[var(--accent)]' : ''} ${className}`}
      >
        {value.map((token) => (
          <span
            key={token}
            className={`inline-flex max-w-full items-center gap-1 rounded-[6px] border px-1.5 py-0.5 text-xs leading-5 font-mono ${chipClass}`}
          >
            <span className="truncate">{token}</span>
            {!disabled && (
              <button
                type="button"
                aria-label={`${t('delete')} ${token}`}
                onClick={(event) => {
                  event.stopPropagation();
                  removeValue(token);
                }}
                className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded ${classes.mutedText} hover:opacity-100`}
              >
                <X size={11} strokeWidth={1.8} />
              </button>
            )}
          </span>
        ))}
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={activeOptionId}
          aria-autocomplete="list"
          value={query}
          disabled={disabled}
          placeholder={value.length === 0 ? placeholder : ''}
          onFocus={() => setOpenState(true)}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          className="min-w-[80px] flex-1 bg-transparent py-0.5 text-sm max-sm:text-[16px] leading-5 outline-none font-mono"
        />
        {value.length > 0 && !disabled && (
          <button
            type="button"
            aria-label={t('clear')}
            onClick={(event) => {
              event.stopPropagation();
              onChange([]);
              inputRef.current?.focus();
            }}
            className={`ml-auto inline-flex h-5 w-5 shrink-0 items-center justify-center rounded ${classes.mutedText} ${classes.buttonHover}`}
          >
            <X size={13} strokeWidth={1.7} />
          </button>
        )}
      </div>

      {open && !disabled && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-multiselectable="true"
          className={`absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto overscroll-contain rounded-[14px] border p-1 ${dropdownClass}`}
        >
          {loading ? (
            <li className={`flex items-center gap-2 px-3 py-2 text-xs ${classes.mutedText}`}>
              <Loader2 size={13} strokeWidth={1.7} className="animate-spin" />
              <span>{notFoundContent || t('set.fetchingModels')}</span>
            </li>
          ) : visibleEntries.length === 0 ? (
            <li className={`px-3 py-2 text-xs ${classes.mutedText}`}>
              {notFoundContent || t('noMatchModels')}
            </li>
          ) : (
            visibleEntries.map((entry, idx) => {
              const selected = value.includes(entry.value);
              const active = idx === clampedActiveIndex;
              return (
                <li
                  key={`${entry.isNew ? 'new:' : ''}${entry.value}`}
                  id={`${listId}-opt-${idx}`}
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    if (entry.isNew) {
                      addValues([entry.value]);
                      setQuery('');
                    } else {
                      toggleValue(entry.value);
                    }
                  }}
                  className={`flex min-h-9 cursor-pointer items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 text-xs font-mono transition-colors ${
                    active || selected ? 'bg-[var(--accent-soft)]' : ''
                  }`}
                >
                  <span className="truncate">{entry.label}</span>
                  {selected && (
                    <span className={`shrink-0 text-[11px] font-sans ${classes.accentText}`}>✓</span>
                  )}
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
};

export interface SpinnerProps {
  spinning: boolean;
  delay?: number;
  children: ReactNode;
}

export const Spinner = ({ spinning, delay = 0, children }: SpinnerProps) => {
  const [visible, setVisible] = useState(spinning && delay === 0);

  useEffect(() => {
    if (!spinning) {
      setVisible(false);
      return;
    }
    if (delay <= 0) {
      setVisible(true);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), delay);
    return () => window.clearTimeout(timer);
  }, [spinning, delay]);

  return (
    <div className="relative" aria-busy={spinning || undefined}>
      <div className={visible ? 'opacity-60 pointer-events-none transition-opacity duration-150' : ''}>
        {children}
      </div>
      {visible && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Loader2 size={22} strokeWidth={1.7} className="animate-spin text-[color:var(--accent)]" />
        </div>
      )}
    </div>
  );
};
