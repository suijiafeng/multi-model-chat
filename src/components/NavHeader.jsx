import { Sun, Moon } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';

// 登录页和 404 页没有侧栏，保留直接切换入口。
const NavHeader = () => {
  const { isDark, toggleTheme, classes } = useTheme();
  const { t, language, changeLanguage } = useLanguage();
  const isZh = language?.startsWith('zh');
  const themeLabel = isDark ? t('switchToLight') : t('switchToDark');
  const ThemeIcon = isDark ? Sun : Moon;
  const buttonClass = `${classes.iconBtn} ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover} ${classes.themeTransition}`;

  return (
    <div className="flex items-center gap-1 shrink-0">
      <button
        type="button"
        onClick={() => changeLanguage(isZh ? 'en' : 'zh')}
        aria-label={isZh ? 'Switch to English' : '切换到中文'}
        title={isZh ? 'English' : '中文'}
        className={buttonClass}
      >
        <span className="grid h-4 w-4 place-items-center select-none text-xs font-medium leading-none tracking-normal">
          {isZh ? '中' : 'EN'}
        </span>
      </button>
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={themeLabel}
        title={themeLabel}
        className={buttonClass}
      >
        <ThemeIcon size={16} strokeWidth={1.6} />
      </button>
    </div>
  );
};

export default NavHeader;
