import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import ToastRegion from '../components/ui/ToastRegion';

export interface ThemeClasses {
  themeTransition: string;
  bg: string;
  panel: string;
  subtle: string;
  elevated: string;
  text: string;
  bodyText: string;
  mutedText: string;
  tertiaryText: string;
  buttonText: string;
  buttonHover: string;
  input: string;
  border: string;
  hairline: string;
  divide: string;
  focusRing: string;
  iconBtn: string;
  menu: string;
  accentBtn: string;
  accentSoft: string;
  accentText: string;
  accentDot: string;
  dangerText: string;
  dangerMenuItem: string;
  warnNotice: string;
  errorNotice: string;
}

export interface ThemeContextValue {
  isDark: boolean;
  setTheme: (nextDark: boolean) => void;
  toggleTheme: () => void;
  classes: ThemeClasses;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

const applyThemeToDocument = (nextDark: boolean): void => {
  const page = nextDark ? '#191816' : '#f7f5f0';
  const root = document.documentElement;
  root.classList.toggle('dark-theme', nextDark);
  // Clear inline overrides written by public/theme-init.js so global.css stays the single source of truth.
  root.style.removeProperty('background');
  root.style.removeProperty('color-scheme');
  root.style.removeProperty('--page-bg');
  root.style.removeProperty('--ink');
  if (root.style.length === 0) root.removeAttribute('style');
  const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (colorSchemeMeta) colorSchemeMeta.setAttribute('content', nextDark ? 'dark' : 'light');
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (themeColorMeta) themeColorMeta.setAttribute('content', page);
};

export const ThemeProvider = ({ children }: { children: ReactNode }) => {
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      const savedTheme = localStorage.getItem('isDarkTheme');
      return savedTheme ? Boolean(JSON.parse(savedTheme)) : false;
    } catch {
      return false;
    }
  });
  const isDarkRef = useRef(isDark);
  const activeTransitionCountRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (activeTransitionCountRef.current > 0) {
        activeTransitionCountRef.current = 0;
        document.documentElement.classList.remove('lr-theme-transitioning');
      }
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('isDarkTheme', JSON.stringify(isDark));
    } catch {
      // Ignore storage errors so theme switching still applies to the document.
    }
    applyThemeToDocument(isDark);
  }, [isDark]);

  const setTheme = useCallback((nextDark: boolean) => {
    if (nextDark === isDarkRef.current) return;
    // Update ref synchronously so rapid toggles before startViewTransition's async callback still alternate.
    isDarkRef.current = nextDark;
    const root = document.documentElement;
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    const startViewTransition =
      typeof document.startViewTransition === 'function'
        ? document.startViewTransition.bind(document)
        : undefined;

    if (prefersReducedMotion || document.visibilityState === 'hidden' || !startViewTransition) {
      setIsDark(nextDark);
      return;
    }

    activeTransitionCountRef.current += 1;
    root.classList.add('lr-theme-transitioning');
    let transition: {
      ready?: Promise<void>;
      updateCallbackDone?: Promise<void>;
      finished: Promise<void>;
    };
    try {
      transition = startViewTransition(() => {
        if (!mountedRef.current) return;
        const targetDark = isDarkRef.current;
        flushSync(() => {
          setIsDark(targetDark);
        });
        applyThemeToDocument(targetDark);
      });
    } catch {
      activeTransitionCountRef.current = Math.max(0, activeTransitionCountRef.current - 1);
      if (activeTransitionCountRef.current === 0) {
        root.classList.remove('lr-theme-transitioning');
      }
      setIsDark(isDarkRef.current);
      return;
    }

    // Skipped transitions reject ready (and updateCallbackDone if the callback throws) with AbortError.
    void transition.ready?.catch(() => {});
    void transition.updateCallbackDone?.catch(() => {});
    void transition.finished
      .catch(() => {})
      .finally(() => {
        activeTransitionCountRef.current = Math.max(0, activeTransitionCountRef.current - 1);
        if (activeTransitionCountRef.current === 0) {
          root.classList.remove('lr-theme-transitioning');
        }
      });
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(!isDarkRef.current);
  }, [setTheme]);

  const theme = useMemo<ThemeContextValue>(
    () => ({
      isDark,
      setTheme,
      toggleTheme,
      classes: {
        themeTransition:
          'transition-[background-color,border-color,color,fill,stroke] duration-150 ease-out',
        bg: isDark ? 'bg-[#191816]' : 'bg-[#f7f5f0]',
        panel: isDark ? 'bg-[#131210]' : 'bg-[#efeae1]',
        subtle: isDark ? 'bg-[#22201d]' : 'bg-[#e9e3d8]',
        elevated: isDark ? 'bg-[#252320]' : 'bg-[#fdfcf8]',
        text: isDark ? 'text-[#f3efe7]' : 'text-[#1f1d1a]',
        bodyText: isDark ? 'text-[#e3dfd6]' : 'text-[#2e2b27]',
        mutedText: isDark ? 'text-[#aba59a]' : 'text-[#59544c]',
        tertiaryText: isDark ? 'text-[#969085]' : 'text-[#6b655c]',
        buttonText: isDark ? 'text-[#aba59a]' : 'text-[#59544c]',
        buttonHover: isDark
          ? 'hover:bg-[#22201d] hover:text-[#f3efe7]'
          : 'hover:bg-[#e5dfd3] hover:text-[#1f1d1a]',
        input: isDark
          ? 'bg-[#252320] text-[#f3efe7] border-[rgba(243,239,231,0.14)] placeholder:text-[#857f74]'
          : 'bg-[#fdfcf8] text-[#1f1d1a] border-[rgba(31,29,26,0.14)] placeholder:text-[#787166]',
        border: isDark ? 'border-[rgba(243,239,231,0.14)]' : 'border-[rgba(31,29,26,0.14)]',
        hairline: isDark ? 'border-[rgba(243,239,231,0.08)]' : 'border-[rgba(31,29,26,0.08)]',
        divide: isDark ? 'divide-[rgba(243,239,231,0.08)]' : 'divide-[rgba(31,29,26,0.08)]',
        focusRing:
          'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent)]',
        iconBtn:
          'inline-flex h-9 w-9 max-sm:h-10 max-sm:w-10 shrink-0 items-center justify-center rounded-[8px]',
        menu: isDark
          ? 'border border-[rgba(243,239,231,0.14)] bg-[#252320] shadow-[0_12px_28px_-6px_rgba(0,0,0,0.52)]'
          : 'border border-[rgba(31,29,26,0.12)] bg-[#fdfcf8] shadow-[0_10px_24px_-6px_rgba(31,29,26,0.14)]',
        accentBtn: isDark
          ? 'bg-[#ece7dc] text-[#191816] hover:bg-[#f5f1e8]'
          : 'bg-[#1f1d1a] text-[#f7f5f0] hover:bg-[#322f2a]',
        accentSoft: 'bg-[var(--accent-soft)] text-[color:var(--accent)]',
        accentText: 'text-[color:var(--accent)]',
        accentDot: 'bg-[var(--accent)]',
        dangerText: isDark ? 'text-[#e58f82]' : 'text-[#9e3528]',
        dangerMenuItem: isDark
          ? 'text-[#e58f82] hover:bg-[#e58f82]/10'
          : 'text-[#9e3528] hover:bg-[#9e3528]/8',
        warnNotice: isDark
          ? 'border-[#4f422b] bg-[#2a251c] text-[#e2b969]'
          : 'border-[#e7dac0] bg-[#fbf7ee] text-[#8a5b14]',
        errorNotice: isDark
          ? 'border-[#5a3b34] bg-[#2a1f1c] text-[#f3dcd6]'
          : 'border-[#e4cbc4] bg-[#f8efec] text-[#7a291e]',
      },
    }),
    [isDark, setTheme, toggleTheme]
  );

  return (
    <ThemeContext.Provider value={theme}>
      {children}
      <ToastRegion />
    </ThemeContext.Provider>
  );
};

export const useTheme = (): ThemeContextValue => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};
