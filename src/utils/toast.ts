// Lightweight toast store replacing antd's `message` API.
// Consumed by <ToastRegion /> (rendered with popover="manual" in the top layer).

export type ToastKind = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
  durationMs: number;
}

const MAX_TOASTS = 3;
const DEFAULT_DURATION_MS: Record<ToastKind, number> = {
  success: 2600,
  info: 2800,
  warning: 3800,
  error: 4500,
};

let seq = 1;
let toasts: ToastItem[] = [];
let announcement: { id: number; text: string; priority: 'polite' | 'assertive' } | null = null;
const listeners = new Set<() => void>();

const emit = (): void => {
  listeners.forEach((fn) => fn());
};

export const subscribeToasts = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const getToasts = (): ToastItem[] => toasts;
export const getToastAnnouncement = () => announcement;

export const dismissToast = (id: number): void => {
  const next = toasts.filter((t) => t.id !== id);
  if (next.length !== toasts.length) {
    toasts = next;
    emit();
  }
};

export const clearToasts = (): void => {
  if (toasts.length === 0) return;
  toasts = [];
  emit();
};

const push = (kind: ToastKind, text: string, durationMs?: number): number => {
  const id = seq++;
  const clean = String(text ?? '').trim();
  if (!clean) return id;
  const item: ToastItem = {
    id,
    kind,
    text: clean,
    durationMs: durationMs ?? DEFAULT_DURATION_MS[kind],
  };
  toasts = [...toasts.slice(-(MAX_TOASTS - 1)), item];
  announcement = {
    id,
    text: clean,
    priority: kind === 'error' || kind === 'warning' ? 'assertive' : 'polite',
  };
  emit();
  return id;
};

export const toast = {
  success: (text: string, durationMs?: number) => push('success', text, durationMs),
  error: (text: string, durationMs?: number) => push('error', text, durationMs),
  warning: (text: string, durationMs?: number) => push('warning', text, durationMs),
  info: (text: string, durationMs?: number) => push('info', text, durationMs),
  dismiss: dismissToast,
  clear: clearToasts,
};
