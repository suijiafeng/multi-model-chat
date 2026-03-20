import { useEffect, useRef, type RefObject } from 'react';
import { shouldDismissOnEscape } from '../utils/ime';

export interface UseDismissableOptions {
  open: boolean;
  refs: ReadonlyArray<RefObject<HTMLElement | null>>;
  onDismiss: () => void;
  onEscape?: () => void;
  dismissOnFocusOut?: boolean;
}

/** Close an open floating layer on outside pointer/focus interaction or capture-phase Esc. */
export const useDismissable = ({
  open,
  refs,
  onDismiss,
  onEscape,
  dismissOnFocusOut = false,
}: UseDismissableOptions): void => {
  const refsRef = useRef(refs);
  const onDismissRef = useRef(onDismiss);
  const onEscapeRef = useRef(onEscape);
  refsRef.current = refs;
  onDismissRef.current = onDismiss;
  onEscapeRef.current = onEscape;

  useEffect(() => {
    if (!open) return;

    const handleOutside = (event: Event) => {
      const target = event.target as Node | null;
      const activeRefs = refsRef.current.filter((ref) => ref.current !== null);
      if (!target || activeRefs.length === 0) return;
      if (activeRefs.some((ref) => ref.current?.contains(target))) return;
      onDismissRef.current();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!shouldDismissOnEscape(event)) return;
      event.preventDefault();
      event.stopPropagation();
      (onEscapeRef.current ?? onDismissRef.current)();
    };

    document.addEventListener('pointerdown', handleOutside);
    if (dismissOnFocusOut) document.addEventListener('focusin', handleOutside);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      if (dismissOnFocusOut) document.removeEventListener('focusin', handleOutside);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open, dismissOnFocusOut]);
};
