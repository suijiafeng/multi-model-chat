// Modern Web Guidance top-layer, popover, anchor-positioning, and live-region helpers.

let popoverPolyfillPromise: Promise<void> | null = null;

/** Conditionally load @oddbird/popover-polyfill only when native Popover API is unavailable. */
export function ensurePopoverPolyfill(): Promise<void> {
  if (popoverPolyfillPromise) return popoverPolyfillPromise;
  if (typeof window === 'undefined' || typeof HTMLElement === 'undefined') {
    return Promise.resolve();
  }
  if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
    popoverPolyfillPromise = import('@oddbird/popover-polyfill').then(() => undefined);
    return popoverPolyfillPromise;
  }
  popoverPolyfillPromise = Promise.resolve();
  return popoverPolyfillPromise;
}

/** Return true when any auto-dismiss popover (menu/popconfirm) is open, ignoring popover="manual" toasts. */
export function hasOpenAutoPopover(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    return Boolean(document.querySelector('[popover="auto"]:popover-open, [popover=""]:popover-open'));
  } catch {
    return Boolean(document.querySelector('[popover="auto"].\\:popover-open, [popover=""].\\:popover-open'));
  }
}

export function supportsClosedBy(): boolean {
  return typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;
}

export function supportsFocusGroup(): boolean {
  return typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;
}

export function supportsAnchorPositioning(): boolean {
  return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('position-area', 'block-end');
}

export function supportsFieldSizing(): boolean {
  return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content');
}

let supportsDisplayTransitionCache: boolean | undefined;

/** Probe real discrete `display` transition support (works around Firefox parsing allow-discrete without transitioning). */
export function canTransitionDisplay(): boolean {
  if (supportsDisplayTransitionCache !== undefined) return supportsDisplayTransitionCache;
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !window.CSS?.supports?.('transition-behavior', 'allow-discrete') ||
    !document.body
  ) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  void getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransitionCache = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransitionCache;
}

export function supportsTopLayerExit(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.CSS?.supports?.('overlay', 'auto')) && canTransitionDisplay();
}

/** Safely check whether a popover element is open, supporting @oddbird/popover-polyfill fallback class. */
export function isPopoverOpen(element: HTMLElement | null): boolean {
  if (!element) return false;
  try {
    return element.matches(':popover-open');
  } catch {
    return element.classList.contains(':popover-open');
  }
}

/** Close a <dialog> or [popover], using data-closing animation fallback when overlay/display exit transitions lack support. */
export async function closeTopLayer(element: HTMLElement | null, kind: 'dialog' | 'popover' = 'dialog'): Promise<void> {
  if (!element) return;
  const isOpen =
    kind === 'dialog'
      ? element instanceof HTMLDialogElement && element.open
      : isPopoverOpen(element);
  if (!isOpen) return;

  if (!supportsTopLayerExit()) {
    element.setAttribute('data-closing', '');
    const animations =
      typeof element.getAnimations === 'function'
        ? element.getAnimations({ subtree: true }).filter((anim) => {
            const endTime = anim.effect?.getComputedTiming?.().endTime;
            return typeof endTime !== 'number' || Number.isFinite(endTime);
          })
        : [];
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise<void>((resolve) => window.setTimeout(resolve, 260)),
      ]);
    }
    if (!element.hasAttribute('data-closing')) return;
    element.removeAttribute('data-closing');
  }

  if (kind === 'dialog' && element instanceof HTMLDialogElement) {
    if (element.open) element.close();
  } else if (typeof (element as HTMLElement & { hidePopover?: () => void }).hidePopover === 'function') {
    try {
      (element as HTMLElement & { hidePopover: () => void }).hidePopover();
    } catch {
      // Already hidden or disconnected.
    }
  }
}

export function isPointerOutsideDialog(event: PointerEvent | MouseEvent, dialog: HTMLDialogElement): boolean {
  const rect = dialog.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

export type FloatingPlacement = 'bottomLeft' | 'bottomRight' | 'topLeft' | 'topRight';

/** Viewport-aware JS positioning fallback for popovers when CSS Anchor Positioning (`position-area`) is unavailable. */
export function positionFloatingPopover(
  anchor: HTMLElement,
  panel: HTMLElement,
  placement: FloatingPlacement = 'bottomRight',
  gap = 6
): void {
  const aRect = anchor.getBoundingClientRect();
  const pRect = panel.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 8;

  const preferTop = placement.startsWith('top');
  const preferRight = placement.endsWith('Right');

  const spaceBelow = vh - aRect.bottom - gap - margin;
  const spaceAbove = aRect.top - gap - margin;

  let top: number;
  if (preferTop) {
    top = spaceAbove >= pRect.height || spaceAbove >= spaceBelow
      ? aRect.top - gap - pRect.height
      : aRect.bottom + gap;
  } else {
    top = spaceBelow >= pRect.height || spaceBelow >= spaceAbove
      ? aRect.bottom + gap
      : aRect.top - gap - pRect.height;
  }

  let left = preferRight ? aRect.right - pRect.width : aRect.left;
  left = Math.max(margin, Math.min(left, vw - margin - pRect.width));
  top = Math.max(margin, Math.min(top, vh - margin - pRect.height));

  panel.style.top = `${Math.round(top)}px`;
  panel.style.left = `${Math.round(left)}px`;
}

export interface AriaNotifyDocument extends Document {
  ariaNotify?: (message: string, options?: { priority?: 'normal' | 'high' }) => void;
}

/** Announce transient status messages via `ariaNotify()` when available, with a boolean indicating native support. */
export function tryAriaNotify(message: string, priority: 'normal' | 'high' = 'normal'): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as AriaNotifyDocument;
  if (typeof doc.ariaNotify === 'function') {
    try {
      doc.ariaNotify(message, { priority });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

/** Show a popover safely using the DOM method when present. */
export function showPopoverSafe(el: HTMLElement | null): void {
  if (!el) return;
  const popoverEl = el as HTMLElement & { showPopover?: () => void };
  if (typeof popoverEl.showPopover === 'function') {
    try {
      if (!isPopoverOpen(el)) popoverEl.showPopover();
    } catch {
      // Polyfill may still be initializing or element is detached.
    }
  }
}

/** Return true when the primary pointer supports hover and fine precision (desktop mouse/trackpad). */
export function isFinePointer(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(hover: hover) and (pointer: fine)').matches)
  );
}

/** Hide a popover safely using the DOM method when present. */
export function hidePopoverSafe(el: HTMLElement | null): void {
  if (!el) return;
  const popoverEl = el as HTMLElement & { hidePopover?: () => void };
  if (typeof popoverEl.hidePopover === 'function') {
    try {
      if (isPopoverOpen(el)) popoverEl.hidePopover();
    } catch {
      // Already closed or detached.
    }
  }
}
