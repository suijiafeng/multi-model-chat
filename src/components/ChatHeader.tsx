import { PanelLeft, PenSquare, PanelRight } from 'lucide-react';
import ModelSelector from './ModelSelector';
import NavHeader from './NavHeader';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';

export interface ChatHeaderProps {
  toggleSidebar: () => void;
  isSidebarOpen?: boolean;
  onNewChat?: () => void;
  sessionTitle?: string;
  onOpenSettings?: () => void;
  artifactCount?: number;
  isArtifactPanelOpen?: boolean;
  onToggleArtifactPanel?: () => void;
}

const getPlatformIsApple = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return /Mac|iPhone|iPad|iPod|macOS|iOS/i.test(nav.userAgentData?.platform || navigator.userAgent || '');
};

const SIDEBAR_HINT = getPlatformIsApple() ? '⌘⇧S' : 'Ctrl+Shift+S';
const NEW_CHAT_HINT = getPlatformIsApple() ? '⌘⇧O' : 'Ctrl+Shift+O';

const ChatHeader = ({
  toggleSidebar,
  isSidebarOpen = true,
  onNewChat,
  sessionTitle = '',
  onOpenSettings,
  artifactCount = 0,
  isArtifactPanelOpen = false,
  onToggleArtifactPanel,
}: ChatHeaderProps) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const panelLabel = t(isArtifactPanelOpen ? 'artifactHidePanel' : 'artifactShowPanel', { n: artifactCount });
  const showSessionTitle = Boolean(sessionTitle.trim()) && !isSidebarOpen;

  return (
    <header
      className={`chat-header relative z-30 h-[calc(3.5rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] px-2.5 sm:px-3 md:px-4 flex items-center justify-between gap-2 shrink-0 ${classes.bg} ${classes.themeTransition}`}
    >
      <div className="flex items-center gap-1 min-w-0 flex-1">
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label={t('toggleSidebar')}
          title={`${t('toggleSidebar')} (${SIDEBAR_HINT})`}
          className={`shrink-0 ${classes.iconBtn} ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover} transition-colors duration-150 ease-out`}
        >
          <PanelLeft size={17} strokeWidth={1.6} />
        </button>
        {!isSidebarOpen && onNewChat && (
          <button
            type="button"
            onClick={onNewChat}
            aria-label={t('newChat')}
            title={`${t('newChat')} (${NEW_CHAT_HINT})`}
            className={`hidden sm:inline-flex shrink-0 ${classes.iconBtn} ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover} transition-colors duration-150 ease-out`}
          >
            <PenSquare size={16} strokeWidth={1.6} />
          </button>
        )}
        <div className="flex-1 sm:flex-initial sm:shrink-0 min-w-0 sm:max-w-[240px] flex justify-center sm:justify-start">
          <ModelSelector onOpenSettings={onOpenSettings} />
        </div>
        {showSessionTitle && (
          <div className="chat-header-title items-center gap-2 min-w-0 flex-1">
            <span aria-hidden="true" className={`shrink-0 text-xs select-none ${classes.tertiaryText}`}>
              /
            </span>
            <span
              title={sessionTitle}
              className={`truncate text-sm max-w-[340px] ${classes.mutedText}`}
            >
              {sessionTitle}
            </span>
          </div>
        )}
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
            className={`inline-flex shrink-0 h-9 max-sm:h-10 items-center gap-1.5 rounded-[8px] px-2.5 text-xs font-medium transition-colors duration-150 ease-out ${classes.focusRing} ${
              isArtifactPanelOpen ? classes.accentSoft : `${classes.buttonText} ${classes.buttonHover}`
            }`}
          >
            <PanelRight size={16} strokeWidth={1.6} />
            <span className="font-mono tabular-nums text-xs">{artifactCount}</span>
          </button>
        )}
        {onNewChat && (
          <button
            type="button"
            onClick={onNewChat}
            aria-label={t('newChat')}
            title={t('newChat')}
            className={`sm:hidden shrink-0 ${classes.iconBtn} ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover} transition-colors duration-150 ease-out`}
          >
            <PenSquare size={16} strokeWidth={1.6} />
          </button>
        )}
        <div className="hidden sm:flex">
          <NavHeader />
        </div>
      </div>
    </header>
  );
};

export default ChatHeader;
