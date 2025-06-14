import React from 'react';
import { Menu } from 'lucide-react';
import NavHeader from './NavHeader';
import { useTheme } from '../contexts/ThemeContext';

const ChatHeader = ({ toggleSidebar }) => {
  const { classes } = useTheme();

  return (
    <div
      className={`flex h-16 items-center justify-between border-b px-5 md:px-6 ${classes.bg} ${classes.border} ${classes.themeTransition}`}
    >
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={toggleSidebar}
          className={`${classes.buttonText} ${classes.buttonHover} rounded-lg p-2`}
        >
          <Menu size={20} />
        </button>
      </div>
      <NavHeader />
    </div>
  );
};

export default ChatHeader;
