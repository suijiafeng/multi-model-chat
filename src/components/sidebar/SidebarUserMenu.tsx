import type { MutableRefObject } from 'react';
import { ChevronUp, LogOut, UserRound } from 'lucide-react';
import type { ThemeClasses } from '../../contexts/ThemeContext';
import type { UserProfile } from '../../types';

export interface SidebarUserMenuProps {
  userProfile: UserProfile;
  accountLabel: string;
  isOpen: boolean;
  isDark: boolean;
  classes: ThemeClasses;
  t: (key: string) => string;
  userMenuRef: MutableRefObject<HTMLDivElement | null>;
  userMenuButtonRef: MutableRefObject<HTMLButtonElement | null>;
  profileActionRef: MutableRefObject<HTMLButtonElement | null>;
  onToggle: () => void;
  onOpenProfile: () => void;
  onSignOut: () => void;
}

const SidebarUserMenu = ({
  userProfile,
  accountLabel,
  isOpen,
  isDark,
  classes,
  t,
  userMenuRef,
  userMenuButtonRef,
  profileActionRef,
  onToggle,
  onOpenProfile,
  onSignOut,
}: SidebarUserMenuProps) => {
  const accountActionClass = `flex w-full items-center gap-2.5 rounded-[8px] min-h-10 sm:min-h-9 px-2.5 text-sm ${classes.focusRing} ${classes.themeTransition} ${classes.text} ${classes.buttonHover}`;

  return (
    <div className={`p-2.5 flex-shrink-0 mt-auto border-t ${classes.hairline}`}>
      <div ref={userMenuRef} className="relative">
        {isOpen && (
          <div className="absolute inset-x-0 bottom-full mb-2 z-20">
            <div className={`rounded-[14px] p-1.5 ${classes.menu}`}>
              <button
                ref={profileActionRef}
                type="button"
                onClick={onOpenProfile}
                className={accountActionClass}
              >
                <UserRound size={15} strokeWidth={1.6} />
                <span>{t('profile')}</span>
              </button>
              <button
                type="button"
                onClick={onSignOut}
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
          aria-expanded={isOpen}
          onClick={onToggle}
          className={`flex w-full items-center justify-between gap-2 rounded-[10px] px-2 py-1.5 text-left ${classes.focusRing} ${classes.themeTransition} ${classes.buttonHover}`}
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
