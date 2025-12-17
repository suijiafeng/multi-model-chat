import { PanelLeft } from 'lucide-react';
import ModelSelector from '../components/ModelSelector';
import NavHeader from './NavHeader';
import { useTheme } from '../contexts/ThemeContext';

// 通透顶栏：与主画布同色融合，左侧放置侧边栏开关与模型选择器，右侧放置语言与主题切换
const ChatHeader = ({ toggleSidebar }) => {
  const { classes } = useTheme();

  return (
    <div
      className={`h-14 px-3 md:px-4 flex items-center justify-between shrink-0 ${classes.bg} ${classes.themeTransition}`}
    >
      <div className="flex items-center gap-1 min-w-0">
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label="切换侧边栏"
          className={`${classes.iconBtn} ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover} transition-colors duration-150 ease-out`}
        >
          <PanelLeft size={17} strokeWidth={1.6} />
        </button>
        <ModelSelector />
      </div>
      <NavHeader />
    </div>
  );
};

export default ChatHeader;
