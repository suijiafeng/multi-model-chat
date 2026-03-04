import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';
import { closeTopLayer, isPointerOutsideDialog, supportsClosedBy } from '../../utils/topLayer';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  subtitle?: ReactNode;
  ariaLabel?: string;
  footer?: ReactNode;
  widthClass?: string;
  lightDismiss?: boolean;
  closeOnEsc?: boolean;
  onCancelBlocked?: () => void;
  splitBody?: boolean;
  compact?: boolean;
  headless?: boolean;
  showCloseButton?: boolean;
  children: ReactNode;
}

const Dialog = ({
  open,
  onClose,
  title,
  subtitle,
  ariaLabel,
  footer,
  widthClass = 'max-w-[520px]',
  lightDismiss = true,
  closeOnEsc = true,
  onCancelBlocked,
  splitBody = false,
  compact = false,
  headless = false,
  showCloseButton = true,
  children,
}: DialogProps) => {
  const { isDark, classes } = useTheme();
  const { t } = useLanguage();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const openRef = useRef(open);
  const onCloseRef = useRef(onClose);
  const closeOnEscRef = useRef(closeOnEsc);
  const onCancelBlockedRef = useRef(onCancelBlocked);
  const lightDismissRef = useRef(lightDismiss);
  const pointerDownOutsideRef = useRef(false);
  const [rendered, setRendered] = useState(open);

  openRef.current = open;
  onCloseRef.current = onClose;
  closeOnEscRef.current = closeOnEsc;
  onCancelBlockedRef.current = onCancelBlocked;
  lightDismissRef.current = lightDismiss;

  useEffect(() => {
    if (open) {
      setRendered(true);
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    let cancelled = false;
    if (open && rendered) {
      dialog.removeAttribute('data-closing');
      if (!dialog.open) {
        try {
          dialog.showModal();
        } catch {
          // Guard against double showModal or detached dialog in tests.
        }
      }
    } else if (!open && dialog.open) {
      void closeTopLayer(dialog, 'dialog').then(() => {
        if (!cancelled && !openRef.current) {
          setRendered(false);
        }
      });
    } else if (!open && !dialog.open) {
      setRendered(false);
    }

    return () => {
      cancelled = true;
    };
  }, [open, rendered]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleCancel = (event: Event) => {
      event.preventDefault();
      if (closeOnEscRef.current) {
        onCloseRef.current();
      } else {
        onCancelBlockedRef.current?.();
      }
    };

    const handleClose = () => {
      if (openRef.current) {
        onCloseRef.current();
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (supportsClosedBy() || !lightDismissRef.current) {
        pointerDownOutsideRef.current = false;
        return;
      }
      pointerDownOutsideRef.current =
        event.target === dialog && isPointerOutsideDialog(event, dialog);
    };

    const handlePointerUp = (event: PointerEvent) => {
      if (supportsClosedBy() || !lightDismissRef.current) {
        pointerDownOutsideRef.current = false;
        return;
      }
      const shouldDismiss =
        pointerDownOutsideRef.current &&
        event.target === dialog &&
        isPointerOutsideDialog(event, dialog);
      pointerDownOutsideRef.current = false;
      if (shouldDismiss) {
        onCloseRef.current();
      }
    };

    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, [rendered]);

  if (!rendered && !open) return null;

  const closedByValue = lightDismiss
    ? 'any'
    : closeOnEsc || Boolean(onCancelBlocked)
      ? 'closerequest'
      : 'none';
  const surfaceClass = isDark
    ? 'bg-[#252320] text-[#f3efe7] border-[rgba(243,239,231,0.12)]'
    : 'bg-[#fdfcf8] text-[#1f1d1a] border-[rgba(31,29,26,0.12)]';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={title && !headless ? titleId : undefined}
      aria-label={!title || headless ? ariaLabel : undefined}
      className={`lr-dialog w-[calc(100vw-24px)] ${widthClass} ${
        headless ? 'lr-dialog-headless bg-transparent border-0 shadow-none p-0 overflow-visible' : `border ${surfaceClass}`
      } ${splitBody ? 'lr-dialog-split' : ''} ${compact ? 'lr-dialog-compact' : ''}`}
      {...({ closedby: closedByValue } as Record<string, string>)}
    >
      {headless ? (
        <div className="relative">
          {showCloseButton && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('close')}
              className="absolute -top-2 -right-2 z-10 inline-flex h-9 w-9 max-sm:h-10 max-sm:w-10 items-center justify-center rounded-full border border-[rgba(243,239,231,0.18)] bg-[#191816]/85 text-[#f3efe7] hover:bg-[#252320] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ededed]"
            >
              <X size={16} strokeWidth={1.8} />
            </button>
          )}
          {children}
        </div>
      ) : (
        <div className="lr-dialog-shell flex min-h-0 flex-col max-h-[calc(100dvh-2*var(--dialog-gutter,16px))]">
          {(title || showCloseButton) && (
            <header
              className={`lr-dialog-header shrink-0 flex items-start justify-between gap-3 border-b ${classes.hairline}`}
            >
              <div className="min-w-0 flex-1">
                {title && (
                  <h1 id={titleId} className="m-0 text-base font-semibold tracking-normal leading-6 text-balance">
                    {title}
                  </h1>
                )}
                {subtitle && (
                  <p className={`mt-0.5 mb-0 text-xs font-normal leading-5 text-pretty ${classes.mutedText}`}>
                    {subtitle}
                  </p>
                )}
              </div>
              {showCloseButton && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t('close')}
                  className={`-mt-1 -mr-1.5 inline-flex h-8 w-8 max-sm:h-10 max-sm:w-10 shrink-0 items-center justify-center rounded-[8px] transition-colors ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
                >
                  <X size={16} strokeWidth={1.6} />
                </button>
              )}
            </header>
          )}

          <div
            className={`lr-dialog-body min-h-0 ${
              splitBody
                ? 'flex flex-col overflow-hidden p-0'
                : 'overflow-y-auto overscroll-contain max-h-[min(74dvh,720px)]'
            }`}
          >
            {children}
          </div>

          {footer && (
            <footer className={`lr-dialog-footer shrink-0 border-t ${classes.hairline}`}>
              {footer}
            </footer>
          )}
        </div>
      )}
    </dialog>
  );
};

export default Dialog;
