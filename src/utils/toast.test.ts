import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  clearToasts,
  dismissToast,
  getToastAnnouncement,
  getToasts,
  subscribeToasts,
  toast,
} from './toast';

describe('toast store', () => {
  beforeEach(() => {
    clearToasts();
  });

  it('caps active toasts at 3 and preserves newest items', () => {
    toast.info('first');
    toast.info('second');
    toast.success('third');
    toast.warning('fourth');

    expect(getToasts().map((t) => t.text)).toEqual(['second', 'third', 'fourth']);
  });

  it('ignores blank messages and supports dismiss / clear with subscriber updates', () => {
    const listener = vi.fn();
    const unsub = subscribeToasts(listener);

    toast.info('   ');
    expect(getToasts()).toHaveLength(0);
    expect(listener).not.toHaveBeenCalled();

    const id = toast.success('saved');
    expect(getToasts()).toHaveLength(1);
    expect(listener).toHaveBeenCalledTimes(1);

    dismissToast(id);
    expect(getToasts()).toHaveLength(0);
    expect(listener).toHaveBeenCalledTimes(2);

    toast.error('boom');
    clearToasts();
    expect(getToasts()).toHaveLength(0);
    unsub();
  });

  it('maps error and warning announcements to assertive priority', () => {
    toast.success('ok');
    expect(getToastAnnouncement()?.priority).toBe('polite');
    toast.warning('careful');
    expect(getToastAnnouncement()?.priority).toBe('assertive');
    toast.error('failed');
    expect(getToastAnnouncement()?.priority).toBe('assertive');
  });
});
