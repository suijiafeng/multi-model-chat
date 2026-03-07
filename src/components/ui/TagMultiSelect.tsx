import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Loader2, X } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';
import { shouldDismissOnEscape, shouldSubmitOnEnter } from '../../utils/ime';
import type { SelectOption } from './Select';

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
