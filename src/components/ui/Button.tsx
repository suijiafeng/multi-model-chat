import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';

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
        ? 'border border-[#ece7dc] bg-[#ece7dc] text-[#191816] hover:bg-[#f5f1e8] disabled:bg-[#22201d] disabled:border-[rgba(243,239,231,0.10)] disabled:text-[#969085]'
        : 'border border-[#1f1d1a] bg-[#1f1d1a] text-[#f7f5f0] hover:bg-[#322f2a] disabled:bg-[#e9e3d8] disabled:border-[rgba(31,29,26,0.10)] disabled:text-[#6b655c]'
      : variant === 'danger'
        ? isDark
          ? 'border border-[#c04a3b] bg-[#c04a3b] text-[#f7f5f0] hover:bg-[#cf594a] disabled:opacity-45'
          : 'border border-[#9e3528] bg-[#9e3528] text-[#f7f5f0] hover:bg-[#872c20] disabled:opacity-45'
        : variant === 'ghost'
          ? `border border-transparent bg-transparent ${classes.mutedText} ${classes.buttonHover} disabled:opacity-45`
          : isDark
            ? 'border border-[rgba(243,239,231,0.14)] bg-[#191816] text-[#e3dfd6] hover:bg-[#22201d] hover:text-[#f3efe7] hover:border-[rgba(243,239,231,0.24)] disabled:text-[#969085] disabled:border-[rgba(243,239,231,0.08)]'
            : 'border border-[rgba(31,29,26,0.14)] bg-[#f7f5f0] text-[#2e2b27] hover:bg-[#efeae1] hover:text-[#1f1d1a] hover:border-[rgba(31,29,26,0.24)] disabled:text-[#6b655c] disabled:border-[rgba(31,29,26,0.08)]';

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
