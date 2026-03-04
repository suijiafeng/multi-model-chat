import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  closeTopLayer,
  hasOpenAutoPopover,
  isPointerOutsideDialog,
  isPopoverOpen,
  positionFloatingPopover,
} from './topLayer';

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

  it('ignores infinite animations and exits promptly in closeTopLayer fallback', async () => {
    vi.stubGlobal('window', {
      CSS: { supports: () => false },
      setTimeout: globalThis.setTimeout,
    });
    vi.stubGlobal('document', { body: {} });
    class FakeDialog {
      open = true;
      attrs = new Set<string>();
      closed = false;
      setAttribute(name: string) {
        this.attrs.add(name);
      }
      hasAttribute(name: string) {
        return this.attrs.has(name);
      }
      removeAttribute(name: string) {
        this.attrs.delete(name);
      }
      close() {
        this.closed = true;
        this.open = false;
      }
      getAnimations() {
        return [
          {
            effect: { getComputedTiming: () => ({ endTime: Infinity }) },
            finished: new Promise<void>(() => {}),
          },
          {
            effect: { getComputedTiming: () => ({ endTime: 150 }) },
            finished: Promise.resolve(),
          },
        ];
      }
    }
    vi.stubGlobal('HTMLDialogElement', FakeDialog);

    const dialog = new FakeDialog();
    const start = Date.now();
    await closeTopLayer(dialog as unknown as HTMLDialogElement, 'dialog');
    const elapsed = Date.now() - start;

    expect(dialog.closed).toBe(true);
    expect(dialog.hasAttribute('data-closing')).toBe(false);
    expect(elapsed).toBeLessThan(150);
  });

  it('aborts closeTopLayer if data-closing is cleared mid-transition', async () => {
    vi.stubGlobal('window', {
      CSS: { supports: () => false },
      setTimeout: globalThis.setTimeout,
    });
    vi.stubGlobal('document', { body: {} });
    let resolveFinish!: () => void;
    class FakeDialog {
      open = true;
      attrs = new Set<string>();
      closed = false;
      setAttribute(name: string) {
        this.attrs.add(name);
      }
      hasAttribute(name: string) {
        return this.attrs.has(name);
      }
      removeAttribute(name: string) {
        this.attrs.delete(name);
      }
      close() {
        this.closed = true;
        this.open = false;
      }
      getAnimations() {
        return [
          {
            effect: { getComputedTiming: () => ({ endTime: 150 }) },
            finished: new Promise<void>((resolve) => {
              resolveFinish = resolve;
            }),
          },
        ];
      }
    }
    vi.stubGlobal('HTMLDialogElement', FakeDialog);

    const dialog = new FakeDialog();
    const pending = closeTopLayer(dialog as unknown as HTMLDialogElement, 'dialog');
    dialog.removeAttribute('data-closing');
    resolveFinish();
    await pending;

    expect(dialog.closed).toBe(false);
    expect(dialog.open).toBe(true);
  });

  it('detects open auto popovers while ignoring manual toast popovers', () => {
    const querySelector = vi.fn().mockReturnValue({ id: 'menu' });
    vi.stubGlobal('document', { querySelector });
    expect(hasOpenAutoPopover()).toBe(true);
    expect(querySelector).toHaveBeenCalledWith('[popover="auto"]:popover-open, [popover=""]:popover-open');

    querySelector.mockImplementationOnce(() => {
      throw new SyntaxError('invalid pseudo-class');
    }).mockReturnValueOnce(null);
    expect(hasOpenAutoPopover()).toBe(false);
  });
});
