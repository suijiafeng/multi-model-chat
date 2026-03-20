import type { MutableRefObject } from 'react';
import { Download, MoreHorizontal, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import type { ThemeClasses } from '../../contexts/ThemeContext';
import { shouldDismissOnEscape, shouldSubmitOnEnter } from '../../utils/ime';
import type { ChatSession } from '../../types';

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

export interface SidebarSessionItemProps {
  session: ChatSession;
  isActive: boolean;
  isMenuOpen: boolean;
  isRenaming: boolean;
  renameDraft: string;
  searchKeyword: string;
  popUpward: boolean;
  isDark: boolean;
  classes: ThemeClasses;
  t: (key: string) => string;
  menuRef: MutableRefObject<HTMLDivElement | null>;
  menuButtonRef: MutableRefObject<HTMLButtonElement | null>;
  onSelect: (id: string) => void;
  onToggleMenu: (id: string) => void;
  onStartRename: (session: ChatSession) => void;
  onRenameDraftChange: (value: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onTogglePinned: (session: ChatSession) => void;
  onDownload: (id: string) => void;
  onDelete: (id: string) => void;
}

const SidebarSessionItem = ({
  session,
  isActive,
  isMenuOpen,
  isRenaming,
  renameDraft,
  searchKeyword,
  popUpward,
  isDark,
  classes,
  t,
  menuRef,
  menuButtonRef,
  onSelect,
  onToggleMenu,
  onStartRename,
  onRenameDraftChange,
  onCommitRename,
  onCancelRename,
  onTogglePinned,
  onDownload,
  onDelete,
}: SidebarSessionItemProps) => (
  <div
    ref={isMenuOpen ? menuRef : null}
    className={`group relative flex items-center justify-between w-full rounded-[8px] text-sm ${classes.themeTransition} ${
      isActive
        ? isDark
          ? 'bg-[#2a2723] text-[#f3efe7]'
          : 'bg-[#dfd8cb] text-[#1f1d1a]'
        : `${classes.text} ${classes.buttonHover}`
    }`}
  >
    {isRenaming ? (
      <div className="flex min-w-0 flex-1 items-center px-2 py-1">
        <input
          autoFocus
          value={renameDraft}
          onChange={(e) => onRenameDraftChange(e.target.value)}
          onBlur={onCommitRename}
          onKeyDown={(e) => {
            if (shouldSubmitOnEnter(e)) onCommitRename();
            if (shouldDismissOnEscape(e)) {
              e.preventDefault();
              onCancelRename();
            }
          }}
          className={`w-full min-w-0 rounded-lg border px-2 py-1 text-[16px] sm:text-sm outline-none ${classes.input} ${classes.themeTransition}`}
        />
      </div>
    ) : (
      <button
        type="button"
        title={session.title || t('newChatTitle')}
        onClick={() => onSelect(session.id)}
        className={`flex min-h-10 sm:min-h-9 min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-left ${classes.focusRing}`}
      >
        {session.pinned && (
          <Pin size={12} strokeWidth={1.7} className={`shrink-0 ${classes.tertiaryText}`} />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate">
            {renderHighlightedText(session.title || t('newChatTitle'), searchKeyword, isDark)}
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
      ref={isMenuOpen ? menuButtonRef : null}
      type="button"
      aria-expanded={isMenuOpen}
      onClick={() => onToggleMenu(session.id)}
      aria-label={t('moreActions')}
      title={t('moreActions')}
      className={`mr-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-opacity duration-150 ease-out hover:opacity-100 focus-visible:opacity-100 max-sm:opacity-100 [@media(hover:none)]:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 ${classes.focusRing} ${
        isMenuOpen || isActive ? 'opacity-100' : 'opacity-0'
      } ${classes.buttonText} ${classes.buttonHover}`}
    >
      <MoreHorizontal size={15} strokeWidth={1.6} />
    </button>
    {isMenuOpen && (
      <div
        className={`absolute right-1 z-30 w-40 rounded-[14px] p-1.5 ${
          popUpward ? 'bottom-full mb-1' : 'top-full mt-1'
        } ${classes.menu}`}
      >
        <button
          type="button"
          onClick={() => onStartRename(session)}
          className={`flex w-full items-center gap-2.5 rounded-[8px] min-h-10 sm:min-h-9 px-2.5 text-sm ${classes.themeTransition} ${classes.text} ${classes.buttonHover}`}
        >
          <Pencil size={15} strokeWidth={1.6} />
          <span>{t('rename')}</span>
        </button>
        <button
          type="button"
          onClick={() => onTogglePinned(session)}
          className={`flex w-full items-center gap-2.5 rounded-[8px] min-h-10 sm:min-h-9 px-2.5 text-sm ${classes.themeTransition} ${classes.text} ${classes.buttonHover}`}
        >
          {session.pinned ? <PinOff size={15} strokeWidth={1.6} /> : <Pin size={15} strokeWidth={1.6} />}
          <span>{session.pinned ? t('unpin') : t('pin')}</span>
        </button>
        <button
          type="button"
          onClick={() => onDownload(session.id)}
          className={`flex w-full items-center gap-2.5 rounded-[8px] min-h-10 sm:min-h-9 px-2.5 text-sm ${classes.themeTransition} ${classes.text} ${classes.buttonHover}`}
        >
          <Download size={15} strokeWidth={1.6} />
          <span>{t('download')}</span>
        </button>
        <button
          type="button"
          onClick={() => onDelete(session.id)}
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

export default SidebarSessionItem;
