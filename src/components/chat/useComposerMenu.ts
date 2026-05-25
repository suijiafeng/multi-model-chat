import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useDismissable } from '../../hooks/useDismissable';

export type ComposerMenuKind = 'plus' | 'effort' | 'context';

export const useComposerMenu = (
  embedded: boolean,
  textareaRef: RefObject<HTMLTextAreaElement | null>
) => {
  const [menu, setMenu] = useState<ComposerMenuKind | null>(null);
  const composerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const keyboardOpenRef = useRef(false);

  const closeMenu = useCallback(() => {
    setMenu(null);
    returnFocusRef.current?.focus({ preventScroll: true });
  }, []);

  const toggleMenu = (name: ComposerMenuKind, event: React.MouseEvent<HTMLButtonElement>) => {
    if (name === menu) {
      closeMenu();
      return;
    }
    triggerRef.current = event.currentTarget;
    keyboardOpenRef.current = event.detail === 0;
    returnFocusRef.current =
      document.activeElement === textareaRef.current ? textareaRef.current : event.currentTarget;
    setMenu(name);
  };

  useDismissable({
    open: Boolean(menu),
    refs: [panelRef, triggerRef],
    onDismiss: () => setMenu(null),
    onEscape: closeMenu,
    dismissOnFocusOut: true,
  });

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const composer = composerRef.current;
    const trigger = triggerRef.current;
    if (!menu || !panel || !composer || !trigger) return;

    const viewport = window.visualViewport;
    const position = () => {
      const box = composer.getBoundingClientRect();
      const gap = 8;
      const top = (viewport?.offsetTop ?? 0) + gap;
      const bottom = top + (viewport?.height ?? window.innerHeight) - 2 * gap;
      const above = box.top - gap - top;
      const below = bottom - box.bottom - gap;
      const down = embedded ? below >= 80 || below >= above : above < 80 && below > above;
      const space = down ? below : above;
      panel.style.maxHeight = `${space < 56 ? bottom - top : space}px`;
      const y =
        space < 56
          ? bottom - panel.offsetHeight
          : down
            ? box.bottom + gap
            : box.top - gap - panel.offsetHeight;
      const left = (viewport?.offsetLeft ?? 0) + gap;
      const right = left + (viewport?.width ?? window.innerWidth) - 2 * gap;
      panel.style.top = `${y}px`;
      panel.style.left = `${Math.max(left, Math.min(trigger.getBoundingClientRect().left, right - panel.offsetWidth))}px`;
    };
    position();
    const selected =
      panel.querySelector<HTMLElement>('[aria-pressed="true"]:not(:disabled), [role="menuitemradio"][aria-checked="true"]:not(:disabled)') ||
      panel.querySelector<HTMLElement>('button:not(:disabled)');
    (keyboardOpenRef.current ? selected : panel)?.focus({ preventScroll: true });
    const onMenuKeyDown = (event: KeyboardEvent) => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const items = Array.from(panel.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      if (!items.length) return;
      const current = items.indexOf(document.activeElement as HTMLButtonElement);
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : current < 0
              ? event.key === 'ArrowUp'
                ? items.length - 1
                : 0
              : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
      event.preventDefault();
      items[next]?.focus({ preventScroll: true });
    };
    panel.addEventListener('keydown', onMenuKeyDown);
    const observer = new ResizeObserver(position);
    observer.observe(composer);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    viewport?.addEventListener('resize', position);
    viewport?.addEventListener('scroll', position);
    return () => {
      panel.removeEventListener('keydown', onMenuKeyDown);
      observer.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      viewport?.removeEventListener('resize', position);
      viewport?.removeEventListener('scroll', position);
    };
  }, [menu, embedded]);

  return { menu, composerRef, panelRef, toggleMenu, closeMenu };
};
