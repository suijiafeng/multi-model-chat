import React from 'react';
import { MessageSquare, Plus, Sun, Moon } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';

export default function ChatHeader({ onNewChat }) {
  const { isDark, toggleTheme, classes } = useTheme();

  return (
    <header
      className={`flex h-16 items-center justify-between border-b px-5 md:px-6 ${classes.bg} ${classes.border} ${classes.themeTransition}`}
    >
      <div className="flex items-center gap-3">
        <div className={`flex items-center gap-2 font-semibold ${classes.text}`}>
          <MessageSquare size={18} />
          <span>AI Chat</span>
        </div>
        <button
          type="button"
          onClick={onNewChat}
          className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm ${classes.border} ${classes.buttonText} ${classes.buttonHover}`}
        >
          <Plus size={15} />
          <span>新对话</span>
        </button>
      </div>
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={isDark ? '切换浅色模式' : '切换深色模式'}
        className={`${classes.themeIcon} ${classes.themeTransition} rounded-lg p-2 hover:bg-black/5`}
      >
        {isDark ? <Sun size={18} /> : <Moon size={18} />}
      </button>
    </header>
  );
}
