import { useCallback, useEffect, useRef, useState } from 'react';
import { copyText } from '../utils/clipboard';
import { toast } from '../utils/toast';
import { useLanguage } from './index';

export interface CopyOptions {
  successKey?: string;
  markCopied?: boolean;
}

/** Copy text with automatic 2s copied feedback, unmount timer cleanup, and failure toast. */
export const useCopyFeedback = (durationMs = 2000) => {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    []
  );

  const copy = useCallback(
    async (text: string, opts?: CopyOptions): Promise<boolean> => {
      const ok = await copyText(text);
      if (!ok) {
        toast.error(t('copyFailed'));
        return false;
      }
      if (opts?.successKey) toast.success(t(opts.successKey));
      if (opts?.markCopied !== false) {
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        setCopied(true);
        timerRef.current = window.setTimeout(() => setCopied(false), durationMs);
      }
      return true;
    },
    [durationMs, t]
  );

  return { copied, copy };
};
