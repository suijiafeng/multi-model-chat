export interface KeyboardEventLike {
  key?: string;
  shiftKey?: boolean;
  defaultPrevented?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  which?: number;
  nativeEvent?: {
    isComposing?: boolean;
    keyCode?: number;
    which?: number;
  };
}

export function isImeComposing(event: KeyboardEventLike | null | undefined): boolean {
  if (!event) return false;
  const native = event.nativeEvent;
  const isComposing = Boolean(event.isComposing || native?.isComposing);
  // 兼容旧 WebKit/Safari 输入法确认态
  const keyCode = event.keyCode ?? native?.keyCode;
  const which = event.which ?? native?.which;
  return isComposing || keyCode === 229 || which === 229;
}

export function shouldSubmitOnEnter(event: KeyboardEventLike | null | undefined): boolean {
  if (!event || event.key !== 'Enter' || event.shiftKey) return false;
  return !isImeComposing(event);
}

export function shouldDismissOnEscape(event: KeyboardEventLike | null | undefined): boolean {
  return Boolean(
    event &&
      event.key === 'Escape' &&
      !event.defaultPrevented &&
      !event.repeat &&
      !isImeComposing(event)
  );
}
