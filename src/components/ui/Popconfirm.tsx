import { cloneElement, isValidElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';
import {
  closeTopLayer,
  hidePopoverSafe,
  isPopoverOpen,
  positionFloatingPopover,
  supportsAnchorPositioning,
} from '../../utils/topLayer';
import { Button } from './Controls';

export interface PopconfirmProps {
  title: ReactNode;
  description?: ReactNode;
  okText?: string;
  cancelText?: string;
  danger?: boolean;
  onConfirm: () => void;
  children: ReactElement<{ onClick?: (e: React.MouseEvent<HTMLElement>) => void; style?: React.CSSProperties }>;
}

const Popconfirm = ({
  title,
  description,
  okText,
  cancelText,
  danger = true,
  onConfirm,
  children,
}: PopconfirmProps) => {
  const { isDark, classes } = useTheme();
  const { t } = useLanguage();
  const popoverId = useId();
  const titleId = useId();
  const safeAnchor = `--lr-pc-${popoverId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const triggerRef = useRef<HTMLElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);

  const reposition = () => {
    const anchor = triggerRef.current;
    const panel = popoverRef.current;
    if (!anchor || !panel || supportsAnchorPositioning()) return;
    positionFloatingPopover(anchor, panel, 'bottomRight', 8);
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
      if (nextOpen) {
        repositionRef.current();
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

    const handleOutsideOrResize = () => {
      if (!supportsAnchorPositioning()) repositionRef.current();
    };

    const handleBlur = () => hidePopoverSafe(popoverRef.current);

    document.addEventListener('keydown', handleEscape, true);
    window.addEventListener('resize', handleOutsideOrResize);
    window.addEventListener('scroll', handleOutsideOrResize, true);
    window.addEventListener('blur', handleBlur);
    return () => {
      document.removeEventListener('keydown', handleEscape, true);
      window.removeEventListener('resize', handleOutsideOrResize);
      window.removeEventListener('scroll', handleOutsideOrResize, true);
      window.removeEventListener('blur', handleBlur);
    };
  }, [open]);

  const handleToggleClick = (event: React.MouseEvent<HTMLElement>) => {
    if (isValidElement(children) && typeof children.props.onClick === 'function') {
      children.props.onClick(event);
    }
  };

  const handleConfirm = () => {
    hidePopoverSafe(popoverRef.current);
    onConfirm();
  };

  const handleCancel = () => {
    void closeTopLayer(popoverRef.current, 'popover');
    triggerRef.current?.focus({ preventScroll: true });
  };

  const childRef = isValidElement(children)
    ? (children as ReactElement & { ref?: React.Ref<HTMLElement> }).ref
    : undefined;

  const setTriggerRef = (node: HTMLElement | null) => {
    triggerRef.current = node;
    if (typeof childRef === 'function') {
      childRef(node);
    } else if (childRef && typeof childRef === 'object' && 'current' in childRef) {
      (childRef as React.MutableRefObject<HTMLElement | null>).current = node;
    }
  };

  const triggerElement = isValidElement(children)
    ? cloneElement(children, {
        ref: setTriggerRef,
        onClick: handleToggleClick,
        popovertarget: popoverId,
        'aria-expanded': open,
        'aria-controls': popoverId,
        style: {
          ...(children.props.style || {}),
          anchorName: safeAnchor,
        } as React.CSSProperties,
      } as Record<string, unknown>)
    : children;

  const surfaceClass = isDark
    ? 'bg-[#252320] text-[#f3efe7] border-[rgba(243,239,231,0.14)] shadow-[0_12px_28px_-6px_rgba(0,0,0,0.52)]'
    : 'bg-[#fdfcf8] text-[#1f1d1a] border-[rgba(31,29,26,0.12)] shadow-[0_12px_28px_-8px_rgba(31,29,26,0.16)]';

  return (
    <>
      {triggerElement}
      <div
        ref={popoverRef}
        id={popoverId}
        aria-labelledby={titleId}
        {...({ popover: 'auto' } as Record<string, string>)}
        style={{ positionAnchor: safeAnchor } as React.CSSProperties}
        className={`lr-popover lr-popconfirm w-64 max-w-[calc(100vw-24px)] rounded-[14px] border p-3 ${surfaceClass}`}
      >
        <div id={titleId} className="text-sm font-medium leading-5 text-balance">{title}</div>
        {description && (
          <div className={`mt-1 text-xs leading-5 text-pretty ${classes.mutedText}`}>{description}</div>
        )}
        <div className="mt-3 flex items-center justify-end gap-2">
          <Button size="sm" onClick={handleCancel}>
            {cancelText || t('cancel')}
          </Button>
          <Button size="sm" variant={danger ? 'danger' : 'primary'} onClick={handleConfirm}>
            {okText || t('confirm')}
          </Button>
        </div>
      </div>
    </>
  );
};

export default Popconfirm;
