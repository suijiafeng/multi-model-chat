import OverflowMenu from './OverflowMenu';
import { Languages, Sun, Moon } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';

// 顶栏、分屏菜单和手机账户菜单共用相同的切换操作。
const useDisplayOptions = () => {
  const { isDark, toggleTheme, classes } = useTheme();
  const { t, language, changeLanguage } = useLanguage();
  const isZh = language?.startsWith('zh');
  return {
    classes,
    isZh,
    label: t('displayOptions'),
    languageAction: {
      key: 'language',
      icon: Languages,
      label: isZh ? 'English' : '中文',
      run: () => changeLanguage(isZh ? 'en' : 'zh'),
    },
    themeAction: {
      key: 'theme',
      icon: isDark ? Sun : Moon,
      label: isDark ? t('switchToLight') : t('switchToDark'),
      run: toggleTheme,
    },
  };
};

export const DisplayMenuItems = ({ className }) => {
  const { languageAction, themeAction } = useDisplayOptions();
  return [languageAction, themeAction].map(({ key, icon: Icon, label, run }) => (
    <button key={key} type="button" onClick={run} className={className}>
      <Icon size={15} strokeWidth={1.6} />
      <span>{label}</span>
    </button>
  ));
};

const NavHeader = ({ collapsible = false }) => {
  const { classes, isZh, label, languageAction, themeAction } = useDisplayOptions();
  const ThemeIcon = themeAction.icon;
  const buttonClass = `${classes.iconBtn} ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover} ${classes.themeTransition}`;

  return (
    <>
      {collapsible && (
        <div className="chat-toolbar-more">
          <OverflowMenu label={label} actions={[languageAction, themeAction]} />
        </div>
      )}
      <div className={`flex items-center gap-1 shrink-0 ${collapsible ? 'chat-toolbar-detail' : ''}`}>
        <button
          type="button"
          onClick={languageAction.run}
          aria-label={isZh ? 'Switch to English' : '切换到中文'}
          title={languageAction.label}
          className={buttonClass}
        >
          <span className="grid h-4 w-4 place-items-center select-none text-xs font-medium leading-none tracking-normal">
            {isZh ? '中' : 'EN'}
          </span>
        </button>
        <button
          type="button"
          onClick={themeAction.run}
          aria-label={themeAction.label}
          title={themeAction.label}
          className={buttonClass}
        >
          <ThemeIcon size={16} strokeWidth={1.6} />
        </button>
      </div>
    </>
  );
};

export default NavHeader;
