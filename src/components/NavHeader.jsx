import { Sun, Moon } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';

// 右上角全局开关：语言切换 + 主题切换
const NavHeader = () => {
  const { isDark, toggleTheme, classes } = useTheme();
  const { t, language, changeLanguage } = useLanguage();
  const isZh = language?.startsWith('zh');

  return (
    <div className="flex items-center gap-1 shrink-0">
      <button
        type="button"
        onClick={() => changeLanguage(isZh ? 'en' : 'zh')}
        aria-label={isZh ? 'Switch to English' : '切换到中文'}
        title={isZh ? 'English' : '中文'}
        className={`${classes.iconBtn} ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover} ${classes.themeTransition}`}
      >
        <span className="grid h-4 w-4 place-items-center select-none text-xs font-medium leading-none tracking-normal">
          {isZh ? '中' : 'EN'}
        </span>
      </button>
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={isDark ? t('switchToLight') : t('switchToDark')}
        title={isDark ? t('switchToLight') : t('switchToDark')}
        className={`${classes.iconBtn} ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover} ${classes.themeTransition}`}
      >
        {isDark ? <Sun size={16} strokeWidth={1.6} /> : <Moon size={16} strokeWidth={1.6} />}
      </button>
    </div>
  );
};

export default NavHeader;
