import { useEffect, useId, useRef, useState } from 'react';
import { Ellipsis, type LucideIcon } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import {
  closeTopLayer,
  hidePopoverSafe,
  isPopoverOpen,
  positionFloatingPopover,
  supportsAnchorPositioning,
  supportsFocusGroup,
  type FloatingPlacement,
} from '../utils/topLayer';

export interface OverflowAction {
  key: string;
  label: string;
  icon: LucideIcon;
  danger?: boolean;
  run?: () => void;
}

export interface OverflowMenuProps {
  label: string;
  actions: OverflowAction[];
  compact?: boolean;
  placement?: FloatingPlacement;
  onOpenChange?: (open: boolean) => void;
}

const OverflowMenu = ({
  label,
  actions,
  compact = false,
  placement = 'bottomRight',
  onOpenChange,
}: OverflowMenuProps) => {
  const { isDark, classes } = useTheme();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerId = useId();
  const popoverId = useId();
  const safeAnchor = `--lr-om-${popoverId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const hasFocusGroup = supportsFocusGroup();
  const visibleActions = actions.filter((a): a is OverflowAction & { run: () => void } => typeof a.run === 'function');
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const reposition = () => {
    const anchor = triggerRef.current;
    const panel = popoverRef.current;
    if (!anchor || !panel || supportsAnchorPositioning()) return;
    positionFloatingPopover(anchor, panel, placement, 6);
  };
  const repositionRef = useRef(reposition);
  repositionRef.current = reposition;

  useEffect(() => {
    const panel = popoverRef.current;
    if (!panel) return;
    const handleToggle = (event: Event) => {
      const newState = (event as Event & { newState?: string }).newState;
      const nextOpen = typeof newState === 'string' ? newState === 'open' : isPopoverOpen(panel);
      setOpen(nextOpen);
      onOpenChangeRef.current?.(nextOpen);
      if (nextOpen) {
        repositionRef.current();
        requestAnimationFrame(() => {
          const firstItem = menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
          firstItem?.focus({ preventScroll: true });
        });
      }
    };
    panel.addEventListener('toggle', handleToggle);
    return () => panel.removeEventListener('toggle', handleToggle);
  }, []);

  useEffect(() => {
    if (!open) return;

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      void closeTopLayer(popoverRef.current, 'popover');
      triggerRef.current?.focus({ preventScroll: true });
    };

    const close = () => {
      hidePopoverSafe(popoverRef.current);
    };

    const handleScroll = (event: Event) => {
      if (supportsAnchorPositioning()) return;
      const target = event.target;
      if (target instanceof Node && popoverRef.current?.contains(target)) return;
      repositionRef.current();
    };

    document.addEventListener('keydown', handleEscape, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('keydown', handleEscape, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [open]);

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []
    );
    if (!items.length) return;
    if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus({ preventScroll: true });
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus({ preventScroll: true });
      return;
    }
    if (hasFocusGroup) return;
    const currentIdx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[(currentIdx + 1) % items.length]?.focus({ preventScroll: true });
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[(currentIdx - 1 + items.length) % items.length]?.focus({ preventScroll: true });
    }
  };

  const panelSurface = isDark
    ? 'border-[rgba(243,239,231,0.14)] bg-[#252320] text-[#f3efe7] shadow-[0_12px_28px_-6px_rgba(0,0,0,0.52)]'
    : 'border-[rgba(31,29,26,0.12)] bg-[#fdfcf8] text-[#1f1d1a] shadow-[0_10px_24px_-6px_rgba(31,29,26,0.14)]';

  return (
    <>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        title={label}
        style={{ anchorName: safeAnchor } as React.CSSProperties}
        {...({ popovertarget: popoverId } as Record<string, string>)}
        className={`inline-flex h-10 w-10 ${compact ? 'sm:h-8 sm:w-8' : ''} shrink-0 items-center justify-center rounded-[8px] transition-colors ${classes.buttonText} ${classes.buttonHover} ${classes.focusRing}`}
      >
        <Ellipsis size={16} strokeWidth={1.6} />
      </button>
      <div
        ref={popoverRef}
        id={popoverId}
        {...({ popover: 'auto' } as Record<string, string>)}
        style={{ positionAnchor: safeAnchor } as React.CSSProperties}
        className={`lr-popover lr-menu-popover lr-menu-${placement} min-w-36 rounded-[14px] border p-1 ${panelSurface}`}
      >
        <div
          ref={menuRef}
          aria-labelledby={triggerId}
          onKeyDown={handleMenuKeyDown}
          {...((hasFocusGroup ? { focusgroup: 'menu nomemory' } : { role: 'menu' }) as Record<string, string>)}
          className="flex flex-col gap-0.5"
        >
          {visibleActions.map(({ key, label: itemLabel, icon: Icon, danger, run }) => (
            <button
              key={key}
              type="button"
              {...(!hasFocusGroup ? { role: 'menuitem' } : {})}
              onClick={(event) => {
                event.stopPropagation();
                hidePopoverSafe(popoverRef.current);
                triggerRef.current?.focus({ preventScroll: true });
                run();
              }}
              className={`flex min-h-10 sm:min-h-9 w-full items-center gap-2 rounded-[8px] px-2.5 text-left text-sm transition-colors ${classes.focusRing} ${
                danger
                  ? isDark
                    ? 'text-[#e58f82] hover:bg-[#352623]'
                    : 'text-[#9e3528] hover:bg-[#f5eae8]'
                  : `${classes.text} ${classes.buttonHover}`
              }`}
            >
              <Icon size={16} strokeWidth={1.6} className="shrink-0" />
              <span className="truncate">{itemLabel}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
};

export default OverflowMenu;
