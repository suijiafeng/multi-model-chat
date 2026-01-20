import OverflowMenu from './OverflowMenu';
import { Languages, Sun, Moon } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';

// 右上角全局开关：语言切换 + 主题切换
const NavHeader = ({ collapsible = false }) => {
  const { isDark, toggleTheme, classes } = useTheme();
  const { t, language, changeLanguage } = useLanguage();
  const isZh = language?.startsWith('zh');
  const switchLanguage = () => changeLanguage(isZh ? 'en' : 'zh');
  const themeLabel = isDark ? t('switchToLight') : t('switchToDark');
  const ThemeIcon = isDark ? Sun : Moon;
  const buttonClass = `${classes.iconBtn} ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover} ${classes.themeTransition}`;

  return (
    <>
      {collapsible && (
        <div className="chat-toolbar-more">
          <OverflowMenu
            label={t('displayOptions')}
            actions={[
              { key: 'language', icon: Languages, label: isZh ? 'English' : '中文', run: switchLanguage },
              { key: 'theme', icon: ThemeIcon, label: themeLabel, run: toggleTheme },
            ]}
          />
        </div>
      )}
      <div className={`flex items-center gap-1 shrink-0 ${collapsible ? 'chat-toolbar-detail' : ''}`}>
        <button
          type="button"
          onClick={switchLanguage}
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
    </>
  );
};

export default NavHeader;
