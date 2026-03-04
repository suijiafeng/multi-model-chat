import { afterEach, describe, expect, it, vi } from 'vitest';
import { isPointerOutsideDialog, isPopoverOpen, positionFloatingPopover } from './topLayer';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('topLayer helpers', () => {
  it('detects pointer clicks strictly outside dialog bounding rect', () => {
    const dialog = {
      getBoundingClientRect: () => ({ left: 100, right: 300, top: 80, bottom: 240 }),
    } as HTMLDialogElement;

    expect(isPointerOutsideDialog({ clientX: 200, clientY: 160 } as PointerEvent, dialog)).toBe(false);
    expect(isPointerOutsideDialog({ clientX: 100, clientY: 80 } as PointerEvent, dialog)).toBe(false);
    expect(isPointerOutsideDialog({ clientX: 99, clientY: 160 } as PointerEvent, dialog)).toBe(true);
    expect(isPointerOutsideDialog({ clientX: 301, clientY: 160 } as PointerEvent, dialog)).toBe(true);
    expect(isPointerOutsideDialog({ clientX: 200, clientY: 79 } as PointerEvent, dialog)).toBe(true);
    expect(isPointerOutsideDialog({ clientX: 200, clientY: 241 } as PointerEvent, dialog)).toBe(true);
  });

  it('flips and clamps floating popovers inside the viewport', () => {
    vi.stubGlobal('window', { innerWidth: 320, innerHeight: 200 });

    const anchor = {
      getBoundingClientRect: () => ({ left: 260, right: 310, top: 160, bottom: 190 }),
    } as HTMLElement;
    const panel = {
      getBoundingClientRect: () => ({ width: 160, height: 100 }),
      style: { top: '', left: '' },
    } as unknown as HTMLElement;

    positionFloatingPopover(anchor, panel, 'bottomRight', 6);
    expect(panel.style.top).toBe('54px');
    expect(panel.style.left).toBe('150px');

    const edgeAnchor = {
      getBoundingClientRect: () => ({ left: 268, right: 318, top: 160, bottom: 190 }),
    } as HTMLElement;
    positionFloatingPopover(edgeAnchor, panel, 'bottomRight', 6);
    expect(panel.style.left).toBe('152px');
  });

  it('falls back to polyfill class when matches(:popover-open) throws', () => {
    const el = {
      matches: () => {
        throw new SyntaxError('invalid pseudo-class');
      },
      classList: {
        contains: (name: string) => name === ':popover-open',
      },
    } as unknown as HTMLElement;

    expect(isPopoverOpen(el)).toBe(true);
    expect(isPopoverOpen(null)).toBe(false);
  });
});
