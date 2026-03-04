import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';
import {
  dismissToast,
  getToastAnnouncement,
  getToasts,
  subscribeToasts,
  type ToastItem,
} from '../../utils/toast';
import { ensurePopoverPolyfill, hidePopoverSafe, showPopoverSafe, tryAriaNotify } from '../../utils/topLayer';

const ToastCard = ({ item }: { item: ToastItem }) => {
  const { isDark, classes } = useTheme();
  const { t } = useLanguage();
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused || item.durationMs <= 0) return;
    const timer = window.setTimeout(() => dismissToast(item.id), item.durationMs);
    return () => window.clearTimeout(timer);
  }, [item.id, item.durationMs, paused]);

  const icon =
    item.kind === 'success' ? (
      <CheckCircle2 size={15} strokeWidth={1.7} className={`shrink-0 ${classes.accentText}`} />
    ) : item.kind === 'error' ? (
      <AlertCircle size={15} strokeWidth={1.7} className={`shrink-0 ${isDark ? 'text-[#e58f82]' : 'text-[#9e3528]'}`} />
    ) : item.kind === 'warning' ? (
      <AlertCircle size={15} strokeWidth={1.7} className={`shrink-0 ${isDark ? 'text-[#e2b969]' : 'text-[#8a5b14]'}`} />
    ) : (
      <Info size={15} strokeWidth={1.7} className={`shrink-0 ${classes.mutedText}`} />
    );

  const surfaceClass = isDark
    ? 'bg-[#252320] text-[#f3efe7] border-[rgba(243,239,231,0.14)] shadow-[0_12px_28px_-8px_rgba(0,0,0,0.55)]'
    : 'bg-[#fdfcf8] text-[#1f1d1a] border-[rgba(31,29,26,0.12)] shadow-[0_10px_24px_-8px_rgba(31,29,26,0.16)]';

  return (
    <div
      className={`lr-toast-item pointer-events-auto flex items-start gap-2.5 rounded-[10px] border px-3 py-2.5 text-sm leading-5 ${surfaceClass}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className="mt-0.5">{icon}</span>
      <span className="min-w-0 flex-1 break-words">{item.text}</span>
      <button
        type="button"
        onClick={() => dismissToast(item.id)}
        aria-label={t('dismissNotification')}
        className={`-mr-1 -mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] transition-colors ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
      >
        <X size={13} strokeWidth={1.7} />
      </button>
    </div>
  );
};

const ToastRegion = () => {
  const { t } = useLanguage();
  const toasts = useSyncExternalStore(subscribeToasts, getToasts, getToasts);
  const announcement = useSyncExternalStore(subscribeToasts, getToastAnnouncement, getToastAnnouncement);
  const regionRef = useRef<HTMLDivElement | null>(null);
  const lastAnnouncedRef = useRef<number>(0);
  const [livePolite, setLivePolite] = useState('');
  const [liveAssertive, setLiveAssertive] = useState('');

  useEffect(() => {
    const el = regionRef.current;
    if (!el) return;
    let cancelled = false;

    const show = () => {
      if (typeof (el as HTMLElement & { showPopover?: () => void }).showPopover === 'function') {
        el.removeAttribute('data-popover-fallback');
        showPopoverSafe(el);
      } else {
        // Keep early toasts visible while @oddbird/popover-polyfill is still loading (or fails offline).
        el.setAttribute('data-popover-fallback', '');
        void ensurePopoverPolyfill()
          .then(() => {
            if (cancelled) return;
            if (typeof (el as HTMLElement & { showPopover?: () => void }).showPopover === 'function') {
              el.removeAttribute('data-popover-fallback');
              showPopoverSafe(el);
            }
          })
          .catch(() => {});
      }
    };

    if (toasts.length > 0) {
      show();
    } else {
      el.removeAttribute('data-popover-fallback');
      hidePopoverSafe(el);
    }

    return () => {
      cancelled = true;
    };
  }, [toasts.length]);

  useEffect(() => {
    if (!announcement || announcement.id === lastAnnouncedRef.current) return;
    lastAnnouncedRef.current = announcement.id;
    const priority = announcement.priority === 'assertive' ? 'high' : 'normal';
    if (tryAriaNotify(announcement.text, priority)) return;

    let frameId: number | undefined;
    if (announcement.priority === 'assertive') {
      setLiveAssertive('');
      frameId = requestAnimationFrame(() => setLiveAssertive(announcement.text));
    } else {
      setLivePolite('');
      frameId = requestAnimationFrame(() => setLivePolite(announcement.text));
    }
    return () => {
      if (frameId !== undefined) cancelAnimationFrame(frameId);
    };
  }, [announcement]);

  return (
    <>
      <div
        ref={regionRef}
        role="region"
        aria-label={t('notifications')}
        {...({ popover: 'manual' } as Record<string, string>)}
        className="lr-toast-region"
      >
        {toasts.map((item) => (
          <ToastCard key={item.id} item={item} />
        ))}
      </div>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {livePolite}
      </div>
      <div className="sr-only" aria-live="assertive" aria-atomic="true">
        {liveAssertive}
      </div>
    </>
  );
};

export default ToastRegion;
