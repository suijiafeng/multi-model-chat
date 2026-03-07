import { useEffect, useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export interface SpinnerProps {
  spinning: boolean;
  delay?: number;
  children: ReactNode;
}

export const Spinner = ({ spinning, delay = 0, children }: SpinnerProps) => {
  const [visible, setVisible] = useState(spinning && delay === 0);

  useEffect(() => {
    if (!spinning) {
      setVisible(false);
      return;
    }
    if (delay <= 0) {
      setVisible(true);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), delay);
    return () => window.clearTimeout(timer);
  }, [spinning, delay]);

  return (
    <div className="relative" aria-busy={spinning || undefined}>
      <div className={visible ? 'opacity-60 pointer-events-none transition-opacity duration-150' : ''}>
        {children}
      </div>
      {visible && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Loader2 size={22} strokeWidth={1.7} className="animate-spin text-[color:var(--accent)]" />
        </div>
      )}
    </div>
  );
};
