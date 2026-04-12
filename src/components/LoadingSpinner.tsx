import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';

const LoadingSpinner = () => {
  const { classes } = useTheme();
  const { t } = useLanguage();

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex app-full-height items-center justify-center ${classes.bg}`}
    >
      <div
        aria-hidden="true"
        className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--border)] border-t-[var(--accent)]"
      />
      <span className="sr-only">{t('loadingHistory')}</span>
    </div>
  );
};

export default LoadingSpinner;
