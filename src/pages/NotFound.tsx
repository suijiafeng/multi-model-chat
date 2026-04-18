import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import AppLogo from '../components/AppLogo';
import NavHeader from '../components/NavHeader';
import { APP_NAME } from '../constants';

const NotFound = () => {
  const { classes } = useTheme();
  const { t } = useLanguage();

  return (
    <div className={`flex flex-col app-full-height ${classes.bg} ${classes.text} ${classes.themeTransition}`}>
      <header className={`h-[calc(3.5rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] px-4 md:px-6 flex items-center justify-between flex-shrink-0 border-b ${classes.hairline}`}>
        <AppLogo name={APP_NAME} />
        <NavHeader />
      </header>
      <main className="flex-1 flex items-center justify-center px-6 pb-16">
        <div className="w-full max-w-[360px] space-y-4">
          <div className={`text-sm font-mono tabular-nums ${classes.tertiaryText}`}>404</div>
          <h1 className="font-editorial-serif text-2xl sm:text-3xl">{t('pageNotFound')}</h1>
          <p className={`text-sm leading-6 text-pretty ${classes.mutedText}`}>{t('pageNotFoundHint')}</p>
          <div className="pt-2">
            <Link
              to="/"
              className={`inline-flex h-10 items-center gap-2 rounded-[8px] px-4 text-sm font-medium transition-all duration-150 ease-out active:scale-[0.99] ${classes.focusRing} ${classes.accentBtn}`}
            >
              <ArrowLeft size={15} strokeWidth={1.6} />
              <span>{t('backToHome')}</span>
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
};

export default NotFound;
