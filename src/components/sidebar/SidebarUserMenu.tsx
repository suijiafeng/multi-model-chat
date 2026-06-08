import type { MutableRefObject } from 'react';
import { ChevronUp, LogOut, Settings, UserRound } from 'lucide-react';
import type { ThemeClasses } from '../../contexts/ThemeContext';
import type { UserProfile } from '../../types';

export interface SidebarUserMenuProps {
  userProfile: UserProfile;
  accountLabel: string;
  isOpen: boolean;
  canSignOut?: boolean;
  providerCount?: number;
  needsModelSetup?: boolean;
  settingsShortcutHint?: string;
  classes: ThemeClasses;
  t: (key: string) => string;
  userMenuRef: MutableRefObject<HTMLDivElement | null>;
  userMenuButtonRef: MutableRefObject<HTMLButtonElement | null>;
  profileActionRef: MutableRefObject<HTMLButtonElement | null>;
  onToggle: () => void;
  onOpenSettings: () => void;
  onOpenProfile: () => void;
  onSignOut: () => void;
}

const SidebarUserMenu = ({
  userProfile,
  accountLabel,
  isOpen,
  canSignOut = true,
  providerCount = 0,
  needsModelSetup,
  settingsShortcutHint = '',
  classes,
  t,
  userMenuRef,
  userMenuButtonRef,
  profileActionRef,
  onToggle,
  onOpenSettings,
  onOpenProfile,
  onSignOut,
}: SidebarUserMenuProps) => {
  const accountActionClass = `${classes.menuItem} ${classes.focusRing} ${classes.themeTransition} ${classes.text} ${classes.buttonHover}`;

  return (
    <div className={`p-2.5 flex-shrink-0 mt-auto border-t space-y-1 ${classes.hairline}`}>
      <button
        type="button"
        onClick={onOpenSettings}
        title={settingsShortcutHint ? `${t('settings')} (${settingsShortcutHint})` : t('settings')}
        className={`flex min-h-10 sm:min-h-9 w-full items-center justify-between gap-2 rounded-[8px] px-2.5 text-sm font-medium ${classes.focusRing} ${classes.themeTransition} ${classes.mutedText} ${classes.buttonHover}`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <Settings size={15} strokeWidth={1.6} className="shrink-0" />
          <span className="truncate">{t('settings')}</span>
        </span>
        {(needsModelSetup ?? providerCount === 0) && (
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 rounded-full shrink-0 bg-[#8a5b14] dark:bg-[#e2b969]"
          />
        )}
      </button>

      <div ref={userMenuRef} className="relative">
        {isOpen && (
          <div className="absolute inset-x-0 bottom-full mb-2 z-20">
            <div role="menu" aria-label={accountLabel} className={`rounded-[14px] p-1.5 ${classes.menu}`}>
              <button
                ref={profileActionRef}
                role="menuitem"
                type="button"
                onClick={onOpenProfile}
                className={accountActionClass}
              >
                <UserRound size={15} strokeWidth={1.6} />
                <span>{t('profile')}</span>
              </button>
              {canSignOut && (
                <button
                  role="menuitem"
                  type="button"
                  onClick={onSignOut}
                  className={`${classes.menuItem} ${classes.focusRing} ${classes.themeTransition} ${classes.dangerMenuItem}`}
                >
                  <LogOut size={15} strokeWidth={1.6} />
                  <span>{t('signOut')}</span>
                </button>
              )}
            </div>
          </div>
        )}
        <button
          ref={userMenuButtonRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={isOpen}
          onClick={onToggle}
          className={`flex min-h-10 sm:min-h-9 w-full items-center justify-between gap-2 rounded-[8px] px-2 py-1.5 text-left ${classes.focusRing} ${classes.themeTransition} ${classes.buttonHover}`}
        >
          <div className="flex items-center min-w-0">
            {userProfile.profile_image_url ? (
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
                userProfile.profile_image_url ? 'hidden' : 'flex'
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
              isOpen ? 'rotate-0' : 'rotate-180'
            }`}
          />
        </button>
      </div>
    </div>
  );
};

export default SidebarUserMenu;
