import { PanelLeft, PenSquare, PanelRight } from 'lucide-react';
import ModelSelector from '../components/ModelSelector';
import NavHeader from './NavHeader';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';

// 窄屏把语言和主题移到账户菜单，给模型名和文件入口留出空间。
const ChatHeader = ({
  toggleSidebar,
  isSidebarOpen = true,
  onNewChat,
  artifactCount = 0,
  isArtifactPanelOpen = false,
  onToggleArtifactPanel,
}) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const panelLabel = t(isArtifactPanelOpen ? 'artifactHidePanel' : 'artifactShowPanel', { n: artifactCount });

  return (
    <div
      className={`chat-toolbar relative z-30 h-[calc(3.5rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] px-3 md:px-4 flex items-center justify-between gap-2 shrink-0 ${classes.bg} ${classes.themeTransition}`}
    >
      <div className="flex items-center gap-1 min-w-0">
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label={t('toggleSidebar')}
          title={t('toggleSidebar')}
          className={`${classes.iconBtn} ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover} transition-colors duration-150 ease-out`}
        >
          <PanelLeft size={17} strokeWidth={1.6} />
        </button>
        {!isSidebarOpen && onNewChat && (
          <button
            type="button"
            onClick={onNewChat}
            aria-label={t('newChat')}
            title={t('newChat')}
            className={`${classes.iconBtn} ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover} transition-colors duration-150 ease-out`}
          >
            <PenSquare size={16} strokeWidth={1.6} />
          </button>
        )}
        <ModelSelector />
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {artifactCount > 0 && onToggleArtifactPanel && (
          <button
            type="button"
            onClick={onToggleArtifactPanel}
            aria-expanded={isArtifactPanelOpen}
            aria-controls={isArtifactPanelOpen ? 'artifact-panel' : undefined}
            aria-label={panelLabel}
            title={panelLabel}
            className={`inline-flex h-9 max-sm:h-10 items-center gap-1.5 rounded-[8px] px-2.5 text-xs font-medium transition-colors duration-150 ease-out ${classes.focusRing} ${
              isArtifactPanelOpen ? classes.accentSoft : `${classes.buttonText} ${classes.buttonHover}`
            }`}
          >
            <PanelRight size={16} strokeWidth={1.6} />
            <span className="font-mono tabular-nums text-xs">{artifactCount}</span>
          </button>
        )}
        <div className="hidden sm:flex">
          <NavHeader collapsible={artifactCount > 0} />
        </div>
      </div>
    </div>
  );
};

export default ChatHeader;
