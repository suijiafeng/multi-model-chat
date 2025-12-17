import { useEffect, useState, useCallback, useRef } from 'react';
import { observer } from 'mobx-react-lite';
import { message as antdMessage, Modal } from 'antd';
import {
  MessageSquare,
  X,
  LogOut,
  PenSquare,
  ChevronUp,
  ChevronDown,
  MoreHorizontal,
  Trash2,
  Download,
  Search,
  Pencil,
  Pin,
  PinOff,
  UserRound,
} from 'lucide-react';
import ProfileModal from './ProfileModal';
import SettingsModal from './SettingsModal';
import AppLogo from './AppLogo';
import { useNavigate, useParams } from 'react-router-dom';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import { userStore } from '../store';
import { getAllSessions, deleteSession, updateSessionTitle, setSessionPinned, searchSessions } from '../store/db';
import { userSignOut } from '../apis/auths';
import { reloadForCurrentUser } from '../store/llmConfig';
import { APP_NAME } from '../constants';
import { shouldSubmitOnEnter } from '../utils/ime';

const RECENT_CHATS_COLLAPSED_KEY = 'recent_chats_collapsed';

const Sidebar = observer(({ isOpen, onClose, onOpen, refreshKey }) => {
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
  // 个人设置弹窗（昵称/数据管理）
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const navigate = useNavigate();
  const { chatId } = useParams();
  const { userProfile } = userStore;
  // null = 尚未从 IndexedDB 加载完成。加载完成前不渲染"暂无聊天记录"，
  // 避免刷新时占位文字先闪现、列表随后才顶上来的抖动
  const [sessions, setSessions] = useState(null);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isRecentChatsCollapsed, setIsRecentChatsCollapsed] = useState(
    () => localStorage.getItem(RECENT_CHATS_COLLAPSED_KEY) === 'true'
  );
  // 当前展开"更多操作"菜单的会话 id（同一时间只能有一个展开）
  const [openMenuSessionId, setOpenMenuSessionId] = useState(null);
  // 会话搜索关键词与防抖全文搜索结果（同时支持标题与消息正文）
  const [searchKeyword, setSearchKeyword] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const userMenuRef = useRef(null);
  const sessionMenuRef = useRef(null);
  const searchInputRef = useRef(null);

  const loadSessions = useCallback(async () => {
    const all = await getAllSessions();
    setSessions(all);
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions, refreshKey]);

  useEffect(() => {
    const q = searchKeyword.trim();
    if (!q) {
      setSearchResults(null);
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      searchSessions(q)
        .then((res) => {
          if (!cancelled) setSearchResults(res);
        })
        .catch(() => {});
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchKeyword, sessions]);

  useEffect(() => {
    if (!isUserMenuOpen) return;

    const handlePointerDown = (event) => {
      if (!userMenuRef.current?.contains(event.target)) {
        setIsUserMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [isUserMenuOpen]);

  useEffect(() => {
    if (!openMenuSessionId) return;

    const handlePointerDown = (event) => {
      if (!sessionMenuRef.current?.contains(event.target)) {
        setOpenMenuSessionId(null);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [openMenuSessionId]);

  // Cmd/Ctrl+K 聚焦搜索框（侧边栏折叠时自动展开再聚焦）
  useEffect(() => {
    const handleKeyDown = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (!isOpen) {
          onOpen?.();
          setTimeout(() => searchInputRef.current?.focus(), 160);
        } else {
          searchInputRef.current?.focus();
        }
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onOpen]);

  // 正在重命名的会话 id 及草稿
  const [renamingId, setRenamingId] = useState(null);
  const [renameDraft, setRenameDraft] = useState('');

  const startRename = useCallback((session) => {
    setOpenMenuSessionId(null);
    setRenamingId(session.id);
    setRenameDraft(session.title || t('newChatTitle'));
  }, [t]);

  const commitRename = useCallback(async () => {
    const id = renamingId;
    const title = renameDraft.trim();
    setRenamingId(null);
    if (!id || !title) return;
    await updateSessionTitle(id, title);
    await loadSessions();
  }, [renamingId, renameDraft, loadSessions]);
  const handleTogglePinned = useCallback(
    async (session) => {
      setOpenMenuSessionId(null);
      await setSessionPinned(session.id, !session.pinned);
      await loadSessions();
    },
    [loadSessions]
  );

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
    (id) => {
      setOpenMenuSessionId(null);
      Modal.confirm({
        title: t('deleteSessionConfirmTitle'),
        content: t('deleteSessionConfirmContent'),
        okText: t('delete'),
        cancelText: t('cancel'),
        okButtonProps: { danger: true },
        onOk: async () => {
          await deleteSession(id);
          setSessions((prev) => (prev ? prev.filter((s) => s.id !== id) : prev));
          // 如果删除的是当前会话，跳到新对话
          if (chatId === id) navigate('/new');
        },
      });
    },
    [chatId, navigate, t]
  );

  const handleDownloadSession = useCallback(async (id) => {
    setOpenMenuSessionId(null);
    try {
      const { exportSessionAsMarkdown } = await import('../utils/exportMarkdown');
      await exportSessionAsMarkdown(id);
    } catch (error) {
      antdMessage.error(t('exportFailed', { msg: error.message }));
    }
  }, [t]);

  const handleSignOut = useCallback(() => {
    setIsUserMenuOpen(false);
    // 免登录体验退出会销毁全部体验数据，确认文案必须把后果说清楚；
    // 正常账号退出也需确认，防止误触（菜单项紧挨着其他入口）
    const isGuestSession = localStorage.getItem('demo_mode') === 'true';
    Modal.confirm({
      title: t('signOutConfirmTitle'),
      content: isGuestSession ? t('signOutConfirmDemoHint') : undefined,
      okText: t('signOut'),
      cancelText: t('cancel'),
      okButtonProps: isGuestSession ? { danger: true } : undefined,
      onOk: async () => {
        // 内部会清理 demo_mode 标记；免登录体验退出时还会销毁该体验身份的全部数据
        await userSignOut();
        userStore.clearUser();
        reloadForCurrentUser(); // 清掉该账号的配置内存缓存（明文 key 不留在内存里）
        navigate('/login', { replace: true });
      },
    });
  }, [navigate, t]);

  const toggleRecentChats = useCallback(() => {
    setIsRecentChatsCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem(RECENT_CHATS_COLLAPSED_KEY, String(next));
      return next;
    });
  }, []);

  return (
    <div
      className={`fixed lg:relative top-0 left-0 flex flex-col h-full border-r ${classes.panel
        } ${classes.text} ${classes.hairline} ${classes.themeTransition} transition-[width,background-color,border-color,color] duration-150 ease-out ${isOpen ? 'w-[260px]' : 'w-0'
        } overflow-hidden z-50`}
    >
      <div className="w-[260px] flex-1 flex flex-col min-h-0">
        <div className="h-14 px-3.5 flex justify-between items-center flex-shrink-0">
          <AppLogo name={APP_NAME} />
          <button
            type="button"
            onClick={onClose}
            aria-label={t('cancel')}
            className={`${classes.iconBtn} ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover} lg:hidden`}
          >
            <X size={16} strokeWidth={1.6} />
          </button>
        </div>

        <div className="px-2.5 pt-1 flex-shrink-0 space-y-1.5">
          <button
            type="button"
            onClick={handleNewChat}
            className={`flex min-h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-sm font-medium ${classes.focusRing} ${classes.themeTransition} ${classes.buttonHover}`}
          >
            <PenSquare size={15} strokeWidth={1.6} className="shrink-0" />
            <span>{t('newChat')}</span>
          </button>
          {/* 会话搜索：标题与消息正文防抖检索，Cmd/Ctrl+K 快速聚焦 */}
          <div className="relative">
            <Search
              size={14}
              strokeWidth={1.6}
              className={`absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none ${classes.tertiaryText}`}
            />
            <input
              ref={searchInputRef}
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              type="text"
              placeholder={`${t('searchChats')} (⌘K)`}
              className={`h-9 w-full rounded-[10px] border pl-8 pr-2.5 text-sm outline-none ${classes.focusRing} ${classes.input} ${classes.themeTransition}`}
            />
          </div>
        </div>
        <button
          type="button"
          onClick={toggleRecentChats}
          className={`mx-2.5 mt-3 flex w-[calc(100%-1.25rem)] items-center justify-between gap-2 rounded-[10px] px-2.5 py-1.5 text-xs font-medium tracking-normal ${classes.tertiaryText} ${classes.themeTransition} ${classes.buttonHover}`}
        >
          <span>{t('recentChats')}</span>
          <ChevronDown
            size={14}
            strokeWidth={1.6}
            className={`shrink-0 transition-transform duration-150 ease-out ${
              isRecentChatsCollapsed ? 'rotate-180' : ''
            }`}
          />
        </button>

        <div className={`min-h-0 flex-1 overflow-hidden px-2.5 transition-[padding] duration-150 ease-out ${
          isRecentChatsCollapsed ? 'pb-0' : 'overflow-y-auto pt-1 pb-4'
        }`}>
          {!isRecentChatsCollapsed && (
            <>
              {sessions === null ? null : sessions.length === 0 ? (
                <div className={`px-2 py-6 text-sm ${classes.mutedText}`}>{t('noChats')}</div>
              ) : (
                <div className="space-y-1">
                  {(() => {
                    const keyword = searchKeyword.trim().toLowerCase();
                    const visibleSessions = keyword
                      ? searchResults ??
                        sessions.filter((s) =>
                          (s.title || t('newChatTitle')).toLowerCase().includes(keyword)
                        )
                      : sessions;
                    if (keyword && searchResults !== null && visibleSessions.length === 0) {
                      return (
                        <div className={`px-2 py-6 text-sm ${classes.mutedText}`}>
                          <p>{t('noSearchResults')}</p>
                          <button
                            type="button"
                            onClick={() => setSearchKeyword('')}
                            className={`mt-2 text-sm underline underline-offset-4 ${classes.text}`}
                          >
                            {t('clearSearch')}
                          </button>
                        </div>
                      );
                    }
                    return visibleSessions.map((session, idx) => {
                      const popUpward = visibleSessions.length >= 4 && idx >= visibleSessions.length - 2;
                      return (
                    <div
                      key={session.id}
                      className={`group relative flex items-center justify-between w-full rounded-[10px] text-sm ${classes.themeTransition} ${chatId === session.id
                        ? isDark
                          ? 'bg-[#2e2e2b] text-[#f4f3ef]'
                          : 'bg-[#e5e3dc] text-[#181816]'
                        : `${classes.text} ${classes.buttonHover}`
                        }`}
                    >
                      {renamingId === session.id ? (
                        <div className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1.5">
                          <MessageSquare size={15} strokeWidth={1.6} className={`shrink-0 ${classes.mutedText}`} />
                          <input
                            autoFocus
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onBlur={commitRename}
                            onKeyDown={(e) => {
                              if (shouldSubmitOnEnter(e)) commitRename();
                              if (e.key === 'Escape') setRenamingId(null);
                            }}
                            className={`w-full min-w-0 rounded-lg border px-2 py-1 text-sm outline-none ${classes.input} ${classes.themeTransition}`}
                          />
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleSelectSession(session.id)}
                          className={`flex min-h-9 min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1.5 text-left ${classes.focusRing}`}
                        >
                          {session.pinned ? (
                            <Pin size={14} strokeWidth={1.6} className={`shrink-0 ${classes.mutedText}`} />
                          ) : (
                            <MessageSquare size={14} strokeWidth={1.6} className={`shrink-0 ${classes.mutedText}`} />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate">{session.title || t('newChatTitle')}</div>
                            {session.matchSnippet && (
                              <div className={`truncate text-xs ${classes.mutedText}`}>
                                {session.matchSnippet}
                              </div>
                            )}
                          </div>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setOpenMenuSessionId((prev) => (prev === session.id ? null : session.id))
                        }
                        aria-label={t('moreActions')}
                        title={t('moreActions')}
                        className={`mr-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-opacity duration-150 ease-out hover:opacity-100 focus-visible:opacity-100 max-sm:opacity-100 group-hover:opacity-100 ${classes.focusRing} ${
                          openMenuSessionId === session.id ? 'opacity-100' : 'opacity-65'
                        } ${classes.buttonText} ${classes.buttonHover}`}
                      >
                        <MoreHorizontal size={15} strokeWidth={1.6} />
                      </button>
                      {openMenuSessionId === session.id && (
                        <div
                          ref={sessionMenuRef}
                          className={`absolute right-1 z-30 w-40 rounded-2xl p-1.5 ${
                            popUpward ? 'bottom-full mb-1' : 'top-full mt-1'
                          } ${classes.menu}`}
                        >
                          <button
                            type="button"
                            onClick={() => startRename(session)}
                            className={`flex w-full items-center gap-2.5 rounded-[10px] min-h-9 px-2.5 text-sm ${classes.themeTransition} ${classes.text} ${classes.buttonHover}`}
                          >
                            <Pencil size={15} strokeWidth={1.6} />
                            <span>{t('rename')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleTogglePinned(session)}
                            className={`flex w-full items-center gap-2.5 rounded-[10px] min-h-9 px-2.5 text-sm ${classes.themeTransition} ${classes.text} ${classes.buttonHover}`}
                          >
                            {session.pinned ? <PinOff size={15} strokeWidth={1.6} /> : <Pin size={15} strokeWidth={1.6} />}
                            <span>{session.pinned ? t('unpin') : t('pin')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadSession(session.id)}
                            className={`flex w-full items-center gap-2.5 rounded-[10px] min-h-9 px-2.5 text-sm ${classes.themeTransition} ${classes.text} ${classes.buttonHover}`}
                          >
                            <Download size={15} strokeWidth={1.6} />
                            <span>{t('download')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSession(session.id)}
                            className={`flex w-full items-center gap-2.5 rounded-[10px] min-h-9 px-2.5 text-sm ${classes.themeTransition} ${
                              isDark
                                ? 'text-red-400 hover:bg-red-500/10'
                                : 'text-red-600 hover:bg-red-50'
                            }`}
                          >
                            <Trash2 size={15} strokeWidth={1.6} />
                            <span>{t('delete')}</span>
                          </button>
                        </div>
                      )}
                    </div>
                      );
                    });
                  })()}
                </div>
              )}
            </>
          )}
        </div>

        {userProfile && (
          <div className={`p-2.5 flex-shrink-0 mt-auto border-t ${classes.hairline}`}>
            <div ref={userMenuRef} className="relative">
              {isUserMenuOpen && (
                <div className="absolute inset-x-0 bottom-full mb-2 z-20">
                  <div className={`rounded-2xl p-1.5 ${classes.menu}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setIsUserMenuOpen(false);
                        setIsProfileOpen(true);
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-[10px] min-h-9 px-2.5 text-sm ${classes.themeTransition} ${classes.text} ${classes.buttonHover}`}
                    >
                      <UserRound size={15} strokeWidth={1.6} />
                      <span>{t('profile')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className={`flex w-full items-center gap-2.5 rounded-[10px] min-h-9 px-2.5 text-sm ${classes.themeTransition} ${
                        isDark
                          ? 'text-red-400 hover:bg-red-500/10'
                          : 'text-red-600 hover:bg-red-50'
                      }`}
                    >
                      <LogOut size={15} strokeWidth={1.6} />
                      <span>{t('signOut')}</span>
                    </button>
                  </div>
                </div>
              )}
              <button
                type="button"
                onClick={() => setIsUserMenuOpen((prev) => !prev)}
                className={`flex w-full items-center justify-between gap-2 rounded-[10px] px-2 py-1.5 text-left ${classes.focusRing} ${classes.themeTransition} ${classes.buttonHover}`}
              >
                <div className="flex items-center min-w-0">
                  {userProfile?.profile_image_url ? (
                    <img
                      src={userProfile.profile_image_url}
                      alt=""
                      onError={(event) => {
                        event.currentTarget.style.display = 'none';
                        const fallback = event.currentTarget.nextElementSibling;
                        if (fallback) fallback.style.display = 'flex';
                      }}
                      className="h-8 w-8 rounded-full object-cover flex-shrink-0"
                    />
                  ) : null}
                  <div
                    className={`h-8 w-8 items-center justify-center rounded-full flex-shrink-0 bg-[#b45309] text-xs font-semibold text-white ${
                      userProfile?.profile_image_url ? 'hidden' : 'flex'
                    }`}
                  >
                    {(userProfile.name || userProfile.email || 'U').slice(0, 2).toUpperCase()}
                  </div>
                  <div className="ml-2.5 min-w-0">
                    <div className="truncate text-sm font-medium leading-tight">
                      {userProfile.name || userProfile.email?.split('@')[0] || '用户'}
                    </div>
                    <div className={`truncate text-xs leading-tight ${classes.mutedText}`}>{userProfile.email}</div>
                  </div>
                </div>
                <ChevronUp
                  size={15}
                  strokeWidth={1.6}
                  className={`${classes.mutedText} transition-transform duration-150 ease-out ${isUserMenuOpen ? 'rotate-0' : 'rotate-180'}`}
                />
              </button>
            </div>
          </div>
        )}
      </div>
      <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
      <ProfileModal
        onOpenModelSettings={() => {
          setIsProfileOpen(false);
          setIsSettingsOpen(true);
        }}
        isOpen={isProfileOpen}
        onClose={() => setIsProfileOpen(false)}
        onChatsUpdated={loadSessions}
        onChatsCleared={() => {
          loadSessions();
          navigate('/new');
        }}
      />
    </div>
  );
});

Sidebar.displayName = 'Sidebar';

export default Sidebar;
