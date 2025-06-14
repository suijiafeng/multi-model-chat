import React, { useEffect, useState, useCallback } from 'react';
import { MessageSquare, X, PenSquare, Trash2 } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import AppLogo from './AppLogo';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import { getAllSessions, deleteSession } from '../store/db';

const Sidebar = ({ isOpen, onClose, refreshKey }) => {
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const { chatId } = useParams();
  const [sessions, setSessions] = useState([]);

  const fetchSessions = useCallback(async () => {
    const list = await getAllSessions();
    setSessions(list);
  }, []);

  useEffect(() => {
    fetchSessions();
  }, [fetchSessions, refreshKey, chatId]);

  const handleNewChat = useCallback(() => {
    navigate('/new');
    if (window.innerWidth < 1024) onClose();
  }, [navigate, onClose]);

  const handleSelectSession = useCallback(
    (id) => {
      navigate(`/c/${id}`);
      if (window.innerWidth < 1024) onClose();
    },
    [navigate, onClose]
  );

  const handleDeleteSession = useCallback(
    async (e, id) => {
      e.stopPropagation();
      await deleteSession(id);
      setSessions((prev) => prev.filter((s) => s.id !== id));
      if (chatId === id) navigate('/new');
    },
    [chatId, navigate]
  );

  return (
    <aside
      className={`fixed inset-y-0 left-0 z-30 flex w-64 flex-col border-r transition-transform duration-200 lg:static ${
        isOpen ? 'translate-x-0' : '-translate-x-full lg:hidden'
      } ${classes.panel} ${classes.border} ${classes.text}`}
    >
      <div className={`flex h-16 items-center justify-between border-b px-4 ${classes.border}`}>
        <div className="flex items-center gap-2 font-semibold">
          <AppLogo size={24} />
          <span>AI Chat</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className={`rounded-lg p-1.5 lg:hidden ${classes.buttonText} ${classes.buttonHover}`}
        >
          <X size={18} />
        </button>
      </div>

      <div className="p-3">
        <button
          type="button"
          onClick={handleNewChat}
          className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium ${classes.border} ${classes.buttonHover}`}
        >
          <PenSquare size={16} />
          <span>{t('newChat')}</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-4">
        <div className={`px-2 py-1.5 text-xs ${classes.mutedText}`}>{t('recentChats')}</div>
        {sessions.map((s) => {
          const active = chatId === s.id;
          return (
            <div
              key={s.id}
              onClick={() => handleSelectSession(s.id)}
              className={`group mt-1 flex cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-sm ${
                active
                  ? isDark
                    ? 'bg-white/10 text-white'
                    : 'bg-black/5 font-medium text-black'
                  : classes.buttonHover
              }`}
            >
              <div className="flex min-w-0 items-center gap-2">
                <MessageSquare size={15} className="shrink-0 opacity-70" />
                <span className="truncate">{s.title}</span>
              </div>
              <button
                type="button"
                onClick={(e) => handleDeleteSession(e, s.id)}
                className="rounded p-1 opacity-0 transition-opacity hover:text-red-500 group-hover:opacity-100"
                aria-label="删除会话"
              >
                <Trash2 size={14} />
              </button>
            </div>
          );
        })}
      </div>
    </aside>
  );
};

export default Sidebar;
