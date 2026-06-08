import { useState } from 'react';
import { Download, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import type { ThemeClasses } from '../../contexts/ThemeContext';
import OverflowMenu, { type OverflowAction } from '../OverflowMenu';
import { shouldDismissOnEscape, shouldSubmitOnEnter } from '../../utils/ime';
import type { ChatSession } from '../../types';

const renderHighlightedText = (text: string, query: string, isDark: boolean) => {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'ig'));
  if (parts.length <= 1) return text;
  const lowerQ = q.toLowerCase();
  return parts.map((part, idx) =>
    part.toLowerCase() === lowerQ ? (
      <mark
        key={idx}
        className={`rounded-[3px] px-0.5 ${
          isDark ? 'bg-[#f3efe7]/20 text-[#f3efe7]' : 'bg-[#1f1d1a]/14 text-[#1f1d1a]'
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
  isRenaming: boolean;
  renameDraft: string;
  searchKeyword: string;
  popUpward: boolean;
  isDark: boolean;
  classes: ThemeClasses;
  t: (key: string) => string;
  onSelect: (id: string) => void;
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
  isRenaming,
  renameDraft,
  searchKeyword,
  popUpward,
  isDark,
  classes,
  t,
  onSelect,
  onStartRename,
  onRenameDraftChange,
  onCommitRename,
  onCancelRename,
  onTogglePinned,
  onDownload,
  onDelete,
}: SidebarSessionItemProps) => {
  const [menuOpen, setMenuOpen] = useState(false);

  const actions: OverflowAction[] = [
    { key: 'rename', label: t('rename'), icon: Pencil, run: () => onStartRename(session) },
    {
      key: 'pin',
      label: session.pinned ? t('unpin') : t('pin'),
      icon: session.pinned ? PinOff : Pin,
      run: () => onTogglePinned(session),
    },
    { key: 'download', label: t('download'), icon: Download, run: () => onDownload(session.id) },
    { key: 'delete', label: t('delete'), icon: Trash2, danger: true, run: () => onDelete(session.id) },
  ];

  return (
    <div
      className={`group relative flex items-center justify-between w-full rounded-[8px] text-sm ${classes.themeTransition} ${
        isActive
          ? isDark
            ? 'bg-[#2f2c27] text-[#f3efe7] font-medium'
            : 'bg-[#dfd8cb] text-[#1f1d1a] font-medium'
          : `${classes.text} ${classes.buttonHover}`
      }`}
    >
      {isRenaming ? (
        <div className="flex min-w-0 flex-1 items-center px-2 py-1">
          <input
            autoFocus
            aria-label={t('rename')}
            value={renameDraft}
            onChange={(e) => onRenameDraftChange(e.target.value)}
            onBlur={onCommitRename}
            onKeyDown={(e) => {
              if (shouldSubmitOnEnter(e)) onCommitRename();
              if (shouldDismissOnEscape(e)) {
                e.preventDefault();
                e.stopPropagation();
                onCancelRename();
              }
            }}
            className={`w-full min-w-0 rounded-[8px] border px-2 py-1 text-[16px] sm:text-sm outline-none ${classes.input} ${classes.focusRing} ${classes.themeTransition}`}
          />
        </div>
      ) : (
        <button
          type="button"
          title={session.title || t('newChatTitle')}
          aria-current={isActive ? 'page' : undefined}
          onClick={() => onSelect(session.id)}
          className={`flex min-h-10 sm:min-h-9 min-w-0 flex-1 items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left ${classes.focusRing}`}
        >
          {session.pinned && (
            <Pin size={12} strokeWidth={1.7} className={`shrink-0 ${classes.tertiaryText}`} aria-hidden="true" />
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate">
              {renderHighlightedText(session.title || t('newChatTitle'), searchKeyword, isDark)}
            </div>
            {session.matchSnippet && (
              <div className={`truncate text-xs font-normal ${classes.mutedText}`}>
                {renderHighlightedText(session.matchSnippet, searchKeyword, isDark)}
              </div>
            )}
          </div>
        </button>
      )}
      {!isRenaming && (
        <div
          className={`mr-0.5 shrink-0 transition-opacity duration-150 ease-out max-sm:opacity-100 [@media(hover:none)]:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 ${
            menuOpen || isActive ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <OverflowMenu
            compact
            label={t('moreActions')}
            placement={popUpward ? 'topRight' : 'bottomRight'}
            actions={actions}
            onOpenChange={setMenuOpen}
          />
        </div>
      )}
    </div>
  );
};

export default SidebarSessionItem;
