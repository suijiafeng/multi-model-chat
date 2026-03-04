import { PanelLeft, PenSquare, PanelRight } from 'lucide-react';
import ModelSelector from './ModelSelector';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';

export interface ChatHeaderProps {
  toggleSidebar: () => void;
  isSidebarOpen?: boolean;
  onNewChat?: () => void;
  artifactCount?: number;
  isArtifactPanelOpen?: boolean;
  onToggleArtifactPanel?: () => void;
}

const ChatHeader = ({
  toggleSidebar,
  isSidebarOpen = true,
  onNewChat,
  artifactCount = 0,
  isArtifactPanelOpen = false,
  onToggleArtifactPanel,
}: ChatHeaderProps) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const panelLabel = t(isArtifactPanelOpen ? 'artifactHidePanel' : 'artifactShowPanel', { n: artifactCount });

  return (
    <div
      className={`relative z-30 h-[calc(3.5rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] px-3 md:px-4 flex items-center justify-between gap-2 shrink-0 ${classes.bg} ${classes.themeTransition}`}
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
      {artifactCount > 0 && onToggleArtifactPanel && (
        <button
          type="button"
          onClick={onToggleArtifactPanel}
          aria-expanded={isArtifactPanelOpen}
          aria-controls={isArtifactPanelOpen ? 'artifact-panel' : undefined}
          aria-label={panelLabel}
          title={panelLabel}
          className={`inline-flex shrink-0 h-9 max-sm:h-10 items-center gap-1.5 rounded-[8px] px-2.5 text-xs font-medium transition-colors duration-150 ease-out ${classes.focusRing} ${
            isArtifactPanelOpen ? classes.accentSoft : `${classes.buttonText} ${classes.buttonHover}`
          }`}
        >
          <PanelRight size={16} strokeWidth={1.6} />
          <span className="font-mono tabular-nums text-xs">{artifactCount}</span>
        </button>
      )}
    </div>
  );
};

export default ChatHeader;
