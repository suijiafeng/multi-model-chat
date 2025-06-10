import React from 'react';
import { MessageSquare, Plus } from 'lucide-react';
import NavHeader from './NavHeader';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';

export default function ChatHeader({ onNewChat }) {
  const { classes } = useTheme();
  const { t } = useLanguage();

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
          <span>{t('newChat')}</span>
        </button>
      </div>
      <NavHeader />
    </header>
  );
}
