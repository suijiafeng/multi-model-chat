import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { shouldDismissOnEscape } from '../../utils/ime';

export const useComposerMenu = (
  embedded: boolean,
  textareaRef: RefObject<HTMLTextAreaElement | null>
) => {
  const [menu, setMenu] = useState<'plus' | 'effort' | null>(null);
  const composerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const keyboardOpenRef = useRef(false);

  const closeMenu = useCallback(() => {
    setMenu(null);
    returnFocusRef.current?.focus({ preventScroll: true });
  }, []);

  const toggleMenu = (name: 'plus' | 'effort', event: React.MouseEvent<HTMLButtonElement>) => {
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
    const dismissOutside = (event: Event) => {
      const target = event.target as Node | null;
      if (target && !panel.contains(target) && !trigger.contains(target)) setMenu(null);
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (!shouldDismissOnEscape(event)) return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
    };
    position();
    const selected =
      panel.querySelector<HTMLElement>('[aria-pressed="true"]') ||
      panel.querySelector<HTMLElement>('button');
    (keyboardOpenRef.current ? selected : panel)?.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(composer);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    viewport?.addEventListener('resize', position);
    viewport?.addEventListener('scroll', position);
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    document.addEventListener('keydown', handleEscape, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      viewport?.removeEventListener('resize', position);
      viewport?.removeEventListener('scroll', position);
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
      document.removeEventListener('keydown', handleEscape, true);
    };
  }, [menu, embedded, closeMenu]);

  return { menu, composerRef, panelRef, toggleMenu, closeMenu };
};
