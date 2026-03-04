import { useEffect, useState, useCallback, useRef } from 'react';
import {
  X,
  LogOut,
  PenSquare,
  ChevronUp,
  MoreHorizontal,
  Trash2,
  Download,
  Search,
  Pencil,
  Pin,
  PinOff,
  UserRound,
  RefreshCw,
  Loader2,
} from 'lucide-react';
import ProfileModal from './ProfileModal';
import SettingsModal from './SettingsModal';
import AppLogo from './AppLogo';
import { ConfirmDialog } from './ui';
import { useNavigate, useParams } from 'react-router-dom';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import { useUserProfile, userStore } from '../store';
import { getAllSessions, deleteSession, updateSessionTitle, setSessionPinned, searchSessions } from '../store/db';
import { isGuestSession, userSignOut } from '../apis/auths';
import { reloadForCurrentUser } from '../store/llmConfig';
import { APP_NAME } from '../constants';
import { shouldDismissOnEscape, shouldSubmitOnEnter } from '../utils/ime';
import { hasOpenAutoPopover } from '../utils/topLayer';
import { classifyError } from '../utils/errorDisplay';
import { groupSessionsByTime } from '../utils/sessionGroups';
import { toast } from '../utils/toast';
import { getErrorMessage, type ChatSession } from '../types';

const SEARCH_SHORTCUT_HINT =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '')
    ? '⌘K'
    : 'Ctrl K';

const GROUP_LABEL_KEYS: Record<string, string> = {
  pinned: 'groupPinned',
  today: 'groupToday',
  yesterday: 'groupYesterday',
  last7Days: 'groupLast7Days',
  earlier: 'groupEarlier',
};

const renderHighlightedText = (text: string, query: string, isDark: boolean) => {
  const raw = String(text || '');
  const q = String(query || '').trim();
  if (!q) return raw;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = raw.split(new RegExp(`(${escaped})`, 'ig'));
  if (parts.length <= 1) return raw;
  const lowerQ = q.toLowerCase();
  return parts.map((part, idx) =>
    part.toLowerCase() === lowerQ ? (
      <mark
        key={idx}
        className={`rounded-[3px] px-0.5 ${
          isDark ? 'bg-white/20 text-[#f3efe7]' : 'bg-black/15 text-[#1f1d1a]'
        }`}
      >
        {part}
      </mark>
    ) : (
      part
    )
  );
};

export interface SidebarProps {
  isOpen: boolean;
  asDrawer: boolean;
  onClose: () => void;
  onOpen?: () => void;
  refreshKey: number;
}

const Sidebar = ({ isOpen, asDrawer, onClose, onOpen, refreshKey }: SidebarProps) => {
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmSignOutOpen, setConfirmSignOutOpen] = useState(false);
  const navigate = useNavigate();
  const { chatId } = useParams();
  const userProfile = useUserProfile();
  const [sessions, setSessions] = useState<ChatSession[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [openMenuSessionId, setOpenMenuSessionId] = useState<string | null>(null);
  const [searchKeyword, setSearchKeyword] = useState('');
  const [searchResults, setSearchResults] = useState<ChatSession[] | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const userMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const profileActionRef = useRef<HTMLButtonElement | null>(null);
  const sessionMenuRef = useRef<HTMLDivElement | null>(null);
  const sessionMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const focusSearchOnOpen = useRef(false);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  const clearSearch = () => {
    setSearchKeyword('');
    searchInputRef.current?.focus();
  };

  const loadSessions = useCallback(async () => {
    try {
      const all = await getAllSessions();
      setLoadError(null);
      setSessions(all);
    } catch (error: unknown) {
      console.error('Error loading sessions:', error);
      setLoadError(error);
      setSessions((prev) => (prev === null ? [] : prev));
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions, refreshKey]);

  useEffect(() => {
    const q = searchKeyword.trim();
    if (!q) {
      setSearchResults(null);
      setIsSearching(false);
      return undefined;
    }
    let cancelled = false;
    setIsSearching(true);
    const timer = window.setTimeout(() => {
      searchSessions(q)
        .then((res) => {
          if (!cancelled) setSearchResults(res);
        })
        .catch((error: unknown) => {
          if (!cancelled) {
            console.error('Error searching sessions:', error);
            toast.error(t('actionFailed', { msg: classifyError(error, t).title }));
          }
        })
        .finally(() => {
          if (!cancelled) setIsSearching(false);
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchKeyword, sessions, t]);

  useEffect(() => {
    if (!isUserMenuOpen) return;
    if (!isOpen) {
      setIsUserMenuOpen(false);
      return;
    }
    profileActionRef.current?.focus({ preventScroll: true });
    const closeIfOutside = (event: Event) => {
      if (!userMenuRef.current?.contains(event.target as Node)) {
        setIsUserMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (shouldDismissOnEscape(event)) {
        event.preventDefault();
        event.stopPropagation();
        setIsUserMenuOpen(false);
        userMenuButtonRef.current?.focus({ preventScroll: true });
      }
    };

    document.addEventListener('pointerdown', closeIfOutside);
    document.addEventListener('focusin', closeIfOutside);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', closeIfOutside);
      document.removeEventListener('focusin', closeIfOutside);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, isUserMenuOpen]);

  useEffect(() => {
    if (!openMenuSessionId) return;
    if (!isOpen) {
      setOpenMenuSessionId(null);
      return;
    }

    const closeIfOutside = (event: Event) => {
      if (!sessionMenuRef.current?.contains(event.target as Node)) {
        setOpenMenuSessionId(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (shouldDismissOnEscape(event)) {
        event.preventDefault();
        event.stopPropagation();
        setOpenMenuSessionId(null);
        sessionMenuButtonRef.current?.focus({ preventScroll: true });
      }
    };

    document.addEventListener('pointerdown', closeIfOutside);
    document.addEventListener('focusin', closeIfOutside);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', closeIfOutside);
      document.removeEventListener('focusin', closeIfOutside);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, openMenuSessionId]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !event.isComposing) {
        event.preventDefault();
        if (!isOpen) {
          focusSearchOnOpen.current = true;
          onOpen?.();
        } else {
          searchInputRef.current?.focus();
        }
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onOpen]);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const startRename = useCallback(
    (session: ChatSession) => {
      setOpenMenuSessionId(null);
      setRenamingId(session.id);
      setRenameDraft(session.title || t('newChatTitle'));
    },
    [t]
  );

  const commitRename = useCallback(async () => {
    const id = renamingId;
    const title = renameDraft.trim();
    setRenamingId(null);
    if (!id || !title) return;
    try {
      await updateSessionTitle(id, title);
      await loadSessions();
    } catch (error: unknown) {
      console.error('Error renaming session:', error);
      toast.error(t('actionFailed', { msg: classifyError(error, t).title }));
    }
  }, [renamingId, renameDraft, loadSessions, t]);

  const handleTogglePinned = useCallback(
    async (session: ChatSession) => {
      setOpenMenuSessionId(null);
      try {
        await setSessionPinned(session.id, !session.pinned);
        await loadSessions();
      } catch (error: unknown) {
        console.error('Error toggling pin:', error);
        toast.error(t('actionFailed', { msg: classifyError(error, t).title }));
      }
    },
    [loadSessions, t]
  );

  const handleNewChat = useCallback(() => {
    navigate('/new');
    if (asDrawer) onClose();
  }, [navigate, asDrawer, onClose]);

  const handleSelectSession = useCallback(
    (id: string) => {
      navigate(`/c/${id}`);
      if (asDrawer) onClose();
    },
    [navigate, asDrawer, onClose]
  );

  const handleDeleteSession = useCallback((id: string) => {
    setOpenMenuSessionId(null);
    setConfirmDeleteId(id);
  }, []);

  const performDeleteSession = useCallback(async () => {
    const id = confirmDeleteId;
    setConfirmDeleteId(null);
    if (!id) return;
    try {
      await deleteSession(id);
      setSessions((prev) => (prev ? prev.filter((s) => s.id !== id) : prev));
      if (chatId === id) navigate('/new');
    } catch (error: unknown) {
      console.error('Error deleting session:', error);
      toast.error(t('actionFailed', { msg: classifyError(error, t).title }));
    }
  }, [confirmDeleteId, chatId, navigate, t]);

  const handleDownloadSession = useCallback(
    async (id: string) => {
      setOpenMenuSessionId(null);
      try {
        const { exportSessionAsMarkdown } = await import('../utils/exportMarkdown');
        await exportSessionAsMarkdown(id);
      } catch (error: unknown) {
        toast.error(t('exportFailed', { msg: getErrorMessage(error) }));
      }
    },
    [t]
  );

  const handleSignOut = useCallback(() => {
    setIsUserMenuOpen(false);
    setConfirmSignOutOpen(true);
  }, []);

  const performSignOut = useCallback(async () => {
    setConfirmSignOutOpen(false);
    await userSignOut();
    userStore.clearUser();
    reloadForCurrentUser();
    navigate('/login', { replace: true });
  }, [navigate]);

  useEffect(() => {
    if (!isOpen) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (focusSearchOnOpen.current) {
      focusSearchOnOpen.current = false;
      searchInputRef.current?.focus({ preventScroll: true });
    } else if (asDrawer) {
      closeButtonRef.current?.focus({ preventScroll: true });
    }
    if (asDrawer) return () => previous?.focus({ preventScroll: true });
    return undefined;
  }, [asDrawer, isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onEsc = (e: KeyboardEvent) => {
      if (
        shouldDismissOnEscape(e) &&
        asDrawer &&
        !openMenuSessionId &&
        !isUserMenuOpen &&
        !isSettingsOpen &&
        !isProfileOpen &&
        !confirmDeleteId &&
        !confirmSignOutOpen &&
        !hasOpenAutoPopover() &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault();
        onClose?.();
      }
    };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [
    isOpen,
    asDrawer,
    openMenuSessionId,
    isUserMenuOpen,
    isSettingsOpen,
    isProfileOpen,
    confirmDeleteId,
    confirmSignOutOpen,
    onClose,
  ]);

  const accountActionClass = `flex w-full items-center gap-2.5 rounded-[8px] min-h-10 sm:min-h-9 px-2.5 text-sm ${classes.focusRing} ${classes.themeTransition} ${classes.text} ${classes.buttonHover}`;
  const accountLabel = isGuestSession()
    ? t('localGuest')
    : userProfile?.name || userProfile?.email?.split('@')[0] || t('defaultUser');

  return (
    <aside
      role={isOpen ? 'complementary' : undefined}
      aria-label={t('recentChats')}
      {...(!isOpen ? ({ inert: '' } as Record<string, string>) : {})}
      className={`${asDrawer ? 'fixed' : 'relative'} shrink-0 top-0 left-0 flex flex-col h-full ${classes.panel} ${classes.text} ${classes.hairline} ${classes.themeTransition} ${
        isOpen ? 'w-[260px] border-r' : 'w-0'
      } overflow-hidden ${asDrawer ? 'z-[61]' : 'z-50'}`}
    >
      <div className="w-[260px] flex-1 flex flex-col min-h-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] lg:pt-0 lg:pb-0">
        <div className="h-14 px-3.5 flex justify-between items-center flex-shrink-0">
          <AppLogo name={APP_NAME} />
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label={t('closeSidebar')}
            className={`${classes.iconBtn} ${classes.focusRing} ${classes.buttonText} ${classes.buttonHover} ${asDrawer ? '' : 'hidden'}`}
          >
            <X size={16} strokeWidth={1.6} />
          </button>
        </div>

        <div className="px-2.5 pt-1 flex-shrink-0 space-y-1.5">
          <button
            type="button"
            onClick={handleNewChat}
            className={`flex min-h-10 sm:min-h-9 w-full items-center gap-2.5 rounded-[8px] px-2.5 text-sm font-medium ${classes.focusRing} ${classes.themeTransition} ${classes.buttonHover}`}
          >
            <PenSquare size={15} strokeWidth={1.6} className="shrink-0" />
            <span>{t('newChat')}</span>
          </button>
          <div className="relative">
            {isSearching ? (
              <Loader2
                size={14}
                strokeWidth={1.6}
                className={`absolute left-2.5 top-1/2 -translate-y-1/2 animate-spin pointer-events-none ${classes.tertiaryText}`}
              />
            ) : (
              <Search
                size={14}
                strokeWidth={1.6}
                className={`absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none ${classes.tertiaryText}`}
              />
            )}
            <input
              ref={searchInputRef}
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              onKeyDown={(e) => {
                if (shouldDismissOnEscape(e) && searchKeyword) {
                  e.preventDefault();
                  e.stopPropagation();
                  clearSearch();
                }
              }}
              type="text"
              placeholder={t('searchChats')}
              aria-label={t('searchChats')}
              aria-keyshortcuts="Meta+K Control+K"
              className={`h-10 sm:h-9 w-full rounded-[8px] pl-8 ${
                searchKeyword ? 'pr-10 sm:pr-9' : 'pr-2.5 sm:pr-16'
              } text-[16px] sm:text-sm outline-none border border-transparent ${classes.focusRing} ${classes.subtle} ${classes.text} ${
                isDark ? 'placeholder:text-[#857f74]' : 'placeholder:text-[#787166]'
              } ${classes.themeTransition}`}
            />
            {searchKeyword ? (
              <button
                type="button"
                onClick={clearSearch}
                aria-label={t('clearSearch')}
                title={t('clearSearch')}
                className={`absolute right-0 top-0 ${classes.iconBtn} ${classes.buttonText} ${classes.buttonHover} ${classes.focusRing} ${classes.themeTransition}`}
              >
                <X size={15} strokeWidth={1.6} />
              </button>
            ) : (
              <kbd
                aria-hidden="true"
                className={`pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 text-xs sm:block ${classes.tertiaryText}`}
              >
                {SEARCH_SHORTCUT_HINT}
              </kbd>
            )}
          </div>
        </div>
        <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 pt-1 pb-4">
          {Boolean(loadError) && (
            <div
              role="alert"
              className={`mx-0.5 mb-2 rounded-xl border px-3 py-2.5 space-y-2 text-xs ${
                isDark
                  ? 'bg-[#2f2624] border-[#4a3935] text-[#f6dfd8]'
                  : 'bg-[#faf3f1] border-[#e8d5cf] text-[#6d3224]'
              }`}
            >
              <div className="leading-5">{t('loadSessionsFailed')}</div>
              <button
                type="button"
                onClick={() => void loadSessions()}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors ${classes.buttonHover} ${classes.focusRing}`}
              >
                <RefreshCw size={12} strokeWidth={1.6} />
                <span>{t('retry')}</span>
              </button>
            </div>
          )}
          {sessions === null ? null : sessions.length === 0 && !searchKeyword.trim() ? (
            loadError ? null : (
              <div className={`px-2 py-6 text-sm ${classes.mutedText}`}>{t('noChats')}</div>
            )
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
                        onClick={clearSearch}
                        className={`mt-1 min-h-10 sm:min-h-9 text-sm underline underline-offset-4 ${classes.text} ${classes.focusRing}`}
                      >
                        {t('clearSearch')}
                      </button>
                    </div>
                  );
                }
                const renderSessionRow = (session: ChatSession, flatIdx: number, totalCount: number) => {
                  const popUpward = totalCount >= 4 && flatIdx >= totalCount - 2;
                  return (
                    <div
                      key={session.id}
                      ref={openMenuSessionId === session.id ? sessionMenuRef : null}
                      className={`group relative flex items-center justify-between w-full rounded-[8px] text-sm ${classes.themeTransition} ${
                        chatId === session.id
                          ? isDark
                            ? 'bg-[#2a2723] text-[#f3efe7]'
                            : 'bg-[#dfd8cb] text-[#1f1d1a]'
                          : `${classes.text} ${classes.buttonHover}`
                      }`}
                    >
                      {renamingId === session.id ? (
                        <div className="flex min-w-0 flex-1 items-center px-2 py-1">
                          <input
                            autoFocus
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onBlur={() => void commitRename()}
                            onKeyDown={(e) => {
                              if (shouldSubmitOnEnter(e)) void commitRename();
                              if (shouldDismissOnEscape(e)) {
                                e.preventDefault();
                                setRenamingId(null);
                              }
                            }}
                            className={`w-full min-w-0 rounded-lg border px-2 py-1 text-[16px] sm:text-sm outline-none ${classes.input} ${classes.themeTransition}`}
                          />
                        </div>
                      ) : (
                        <button
                          type="button"
                          title={session.title || t('newChatTitle')}
                          onClick={() => handleSelectSession(session.id)}
                          className={`flex min-h-10 sm:min-h-9 min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-left ${classes.focusRing}`}
                        >
                          {session.pinned && (
                            <Pin size={12} strokeWidth={1.7} className={`shrink-0 ${classes.tertiaryText}`} />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate">
                              {renderHighlightedText(
                                session.title || t('newChatTitle'),
                                searchKeyword,
                                isDark
                              )}
                            </div>
                            {session.matchSnippet && (
                              <div className={`truncate text-xs ${classes.mutedText}`}>
                                {renderHighlightedText(session.matchSnippet, searchKeyword, isDark)}
                              </div>
                            )}
                          </div>
                        </button>
                      )}
                      <button
                        ref={openMenuSessionId === session.id ? sessionMenuButtonRef : null}
                        type="button"
                        aria-expanded={openMenuSessionId === session.id}
                        onClick={() =>
                          setOpenMenuSessionId((prev) => (prev === session.id ? null : session.id))
                        }
                        aria-label={t('moreActions')}
                        title={t('moreActions')}
                        className={`mr-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-opacity duration-150 ease-out hover:opacity-100 focus-visible:opacity-100 max-sm:opacity-100 [@media(hover:none)]:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 ${classes.focusRing} ${
                          openMenuSessionId === session.id || chatId === session.id
                            ? 'opacity-100'
                            : 'opacity-0'
                        } ${classes.buttonText} ${classes.buttonHover}`}
                      >
                        <MoreHorizontal size={15} strokeWidth={1.6} />
                      </button>
                      {openMenuSessionId === session.id && (
                        <div
                          className={`absolute right-1 z-30 w-40 rounded-[14px] p-1.5 ${
                            popUpward ? 'bottom-full mb-1' : 'top-full mt-1'
                          } ${classes.menu}`}
                        >
                          <button
                            type="button"
                            onClick={() => startRename(session)}
                            className={`flex w-full items-center gap-2.5 rounded-[8px] min-h-10 sm:min-h-9 px-2.5 text-sm ${classes.themeTransition} ${classes.text} ${classes.buttonHover}`}
                          >
                            <Pencil size={15} strokeWidth={1.6} />
                            <span>{t('rename')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleTogglePinned(session)}
                            className={`flex w-full items-center gap-2.5 rounded-[8px] min-h-10 sm:min-h-9 px-2.5 text-sm ${classes.themeTransition} ${classes.text} ${classes.buttonHover}`}
                          >
                            {session.pinned ? <PinOff size={15} strokeWidth={1.6} /> : <Pin size={15} strokeWidth={1.6} />}
                            <span>{session.pinned ? t('unpin') : t('pin')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDownloadSession(session.id)}
                            className={`flex w-full items-center gap-2.5 rounded-[8px] min-h-10 sm:min-h-9 px-2.5 text-sm ${classes.themeTransition} ${classes.text} ${classes.buttonHover}`}
                          >
                            <Download size={15} strokeWidth={1.6} />
                            <span>{t('download')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSession(session.id)}
                            className={`flex w-full items-center gap-2.5 rounded-[8px] min-h-10 sm:min-h-9 px-2.5 text-sm ${classes.themeTransition} ${
                              isDark
                                ? 'text-[#e58f82] hover:bg-[#e58f82]/10'
                                : 'text-[#9e3528] hover:bg-[#9e3528]/8'
                            }`}
                          >
                            <Trash2 size={15} strokeWidth={1.6} />
                            <span>{t('delete')}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                };

                if (keyword) {
                  return visibleSessions.map((session, idx) =>
                    renderSessionRow(session, idx, visibleSessions.length)
                  );
                }

                const groups = groupSessionsByTime(visibleSessions);
                let flatCursor = 0;
                return groups.map((group, gIdx) => (
                  <div key={group.key}>
                    <div
                      className={`px-2.5 pb-1 text-xs font-medium select-none ${
                        gIdx === 0 ? 'pt-0.5' : 'pt-3'
                      } ${classes.tertiaryText}`}
                    >
                      {t(GROUP_LABEL_KEYS[group.key])}
                    </div>
                    <div className="space-y-1">
                      {group.sessions.map((session) =>
                        renderSessionRow(session, flatCursor++, visibleSessions.length)
                      )}
                    </div>
                  </div>
                ));
              })()}
            </div>
          )}
        </div>

        {userProfile && (
          <div className={`p-2.5 flex-shrink-0 mt-auto border-t ${classes.hairline}`}>
            <div ref={userMenuRef} className="relative">
              {isUserMenuOpen && (
                <div className="absolute inset-x-0 bottom-full mb-2 z-20">
                  <div className={`rounded-[14px] p-1.5 ${classes.menu}`}>
                    <button
                      ref={profileActionRef}
                      type="button"
                      onClick={() => {
                        setIsUserMenuOpen(false);
                        setIsProfileOpen(true);
                      }}
                      className={accountActionClass}
                    >
                      <UserRound size={15} strokeWidth={1.6} />
                      <span>{t('profile')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className={`flex w-full items-center gap-2.5 rounded-[8px] min-h-10 sm:min-h-9 px-2.5 text-sm ${classes.focusRing} ${classes.themeTransition} ${
                        isDark
                          ? 'text-[#e58f82] hover:bg-[#e58f82]/10'
                          : 'text-[#9e3528] hover:bg-[#9e3528]/8'
                      }`}
                    >
                      <LogOut size={15} strokeWidth={1.6} />
                      <span>{t('signOut')}</span>
                    </button>
                  </div>
                </div>
              )}
              <button
                ref={userMenuButtonRef}
                type="button"
                aria-expanded={isUserMenuOpen}
                onClick={() => setIsUserMenuOpen((prev) => !prev)}
                className={`flex w-full items-center justify-between gap-2 rounded-[10px] px-2 py-1.5 text-left ${classes.focusRing} ${classes.themeTransition} ${classes.buttonHover}`}
              >
                <div className="flex items-center min-w-0">
                  {userProfile?.profile_image_url ? (
                    <img
                      src={userProfile.profile_image_url}
                      alt=""
                      referrerPolicy="no-referrer"
                      onError={(event) => {
                        event.currentTarget.style.display = 'none';
                        const fallback = event.currentTarget.nextElementSibling;
                        if (fallback instanceof HTMLElement) fallback.style.display = 'flex';
                      }}
                      className="h-8 w-8 rounded-full object-cover flex-shrink-0"
                    />
                  ) : null}
                  <div
                    aria-hidden="true"
                    className={`h-8 w-8 items-center justify-center rounded-full flex-shrink-0 bg-[#a34f1d] text-xs font-semibold text-[#f7f5f0] ${
                      userProfile?.profile_image_url ? 'hidden' : 'flex'
                    }`}
                  >
                    {(userProfile.name || userProfile.email || 'U').slice(0, 2).toUpperCase()}
                  </div>
                  <span className="ml-2.5 truncate text-sm font-medium">{accountLabel}</span>
                </div>
                <ChevronUp
                  size={15}
                  strokeWidth={1.6}
                  className={`${classes.mutedText} transition-transform duration-150 ease-out ${
                    isUserMenuOpen ? 'rotate-0' : 'rotate-180'
                  }`}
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
        onChatsUpdated={() => void loadSessions()}
        onChatsCleared={() => {
          void loadSessions();
          navigate('/new');
        }}
      />
      <ConfirmDialog
        open={Boolean(confirmDeleteId)}
        title={t('deleteSessionConfirmTitle')}
        content={t('deleteSessionConfirmContent')}
        okText={t('delete')}
        cancelText={t('cancel')}
        danger
        onCancel={() => setConfirmDeleteId(null)}
        onConfirm={performDeleteSession}
      />
      <ConfirmDialog
        open={confirmSignOutOpen}
        title={t('signOutConfirmTitle')}
        content={isGuestSession() ? t('signOutConfirmDemoHint') : undefined}
        okText={t('signOut')}
        cancelText={t('cancel')}
        onCancel={() => setConfirmSignOutOpen(false)}
        onConfirm={performSignOut}
      />
    </aside>
  );
};

Sidebar.displayName = 'Sidebar';

export default Sidebar;
