import { createContext, useContext, useState, useEffect, useMemo } from 'react';
import { ConfigProvider, App as AntdApp, theme as antdTheme } from 'antd';

const ThemeContext = createContext();

const FONT_FAMILY =
  '"Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Source Han Sans SC", sans-serif';

// DESIGN.md — Warm Linen Paper & Architectural Forest Ink
// 浅色：画布 #f7f5f0 / 侧栏 #efeae1 / 次级 #e9e3d8 / 浮层 #fdfcf8（无纯白纯黑）
// 深色：画布 #191816 / 侧栏 #131210 / 次级 #22201d / 浮层 #252320
// 强调色：建筑墨绿 #2b5c42（浅）/ #82ba97（深）
const buildAntdTheme = (isDark) => ({
  algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
  token: {
    colorPrimary: isDark ? '#82ba97' : '#2b5c42',
    colorInfo: isDark ? '#82ba97' : '#2b5c42',
    colorLink: isDark ? '#82ba97' : '#2b5c42',
    colorTextLightSolid: isDark ? '#191816' : '#f7f5f0',
    colorSuccess: isDark ? '#79be92' : '#2b6944',
    colorWarning: isDark ? '#e2b969' : '#8a5b14',
    colorError: isDark ? '#e58f82' : '#9e3528',
    colorBgBase: isDark ? '#191816' : '#f7f5f0',
    colorBgContainer: isDark ? '#252320' : '#fdfcf8',
    colorBgElevated: isDark ? '#252320' : '#fdfcf8',
    colorBorder: isDark ? 'rgba(243,239,231,0.14)' : 'rgba(31,29,26,0.14)',
    colorText: isDark ? '#f3efe7' : '#1f1d1a',
    colorTextSecondary: isDark ? '#aba59a' : '#59544c',
    ...(isDark
      ? {
          colorTextDisabled: 'rgba(243,239,231,0.35)',
          colorBgContainerDisabled: '#131210',
        }
      : {}),
    borderRadius: 8,
    borderRadiusLG: 16,
    fontFamily: FONT_FAMILY,
    fontSize: 14,
    controlHeight: 36,
    wireframe: false,
  },
  components: {
    Button: {
      primaryShadow: 'none',
      defaultShadow: 'none',
      dangerShadow: 'none',
      primaryColor: isDark ? '#191816' : '#f7f5f0',
    },
    Modal: {
      borderRadiusLG: 16,
    },
  },
});

export const ThemeProvider = ({ children }) => {
  const [isDark, setIsDark] = useState(() => {
    const savedTheme = localStorage.getItem('isDarkTheme');
    return savedTheme ? JSON.parse(savedTheme) : false;
  });

  useEffect(() => {
    const page = isDark ? '#191816' : '#f7f5f0';
    const root = document.documentElement;
    localStorage.setItem('isDarkTheme', JSON.stringify(isDark));
    document.body.style.background = page;
    root.style.background = page;
    root.classList.toggle('dark-theme', isDark);
    root.style.colorScheme = isDark ? 'dark' : 'light';
    root.style.setProperty('--cursor-color', isDark ? '#f3efe7' : '#1f1d1a');
    root.style.setProperty('--page-bg', page);
    root.style.setProperty('--ink', isDark ? '#f3efe7' : '#1f1d1a');
    root.style.setProperty('--accent', isDark ? '#82ba97' : '#2b5c42');
    root.style.setProperty('--surface-sidebar', isDark ? '#131210' : '#efeae1');
    root.style.setProperty('--surface-subtle', isDark ? '#22201d' : '#e9e3d8');
    root.style.setProperty('--surface-elevated', isDark ? '#252320' : '#fdfcf8');
    root.style.setProperty('--table-header-bg', isDark ? '#22201d' : '#e9e3d8');
    root.style.setProperty('--table-row-hover', isDark ? '#211f1c' : '#f1ece2');
    root.style.setProperty('--shimmer-base', isDark ? '#857f74' : '#59544c');
    root.style.setProperty('--shimmer-hi', isDark ? '#f3efe7' : '#1f1d1a');
    root.style.setProperty(
      '--scrollbar-thumb',
      isDark ? 'rgba(243,239,231,0.16)' : 'rgba(31,29,26,0.18)'
    );
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', page);
    ConfigProvider.config({ theme: buildAntdTheme(isDark) });
  }, [isDark]);

  const toggleTheme = () => {
    setIsDark((prev) => !prev);
  };

  const theme = useMemo(
    () => ({
      isDark,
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
        focusRing: isDark
          ? 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#82ba97]'
          : 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2b5c42]',
        iconBtn: 'inline-flex h-9 w-9 max-sm:h-10 max-sm:w-10 shrink-0 items-center justify-center rounded-[8px]',
        menu: isDark
          ? 'border border-[rgba(243,239,231,0.14)] bg-[#252320] shadow-[0_12px_28px_-6px_rgba(0,0,0,0.52)]'
          : 'border border-[rgba(31,29,26,0.12)] bg-[#fdfcf8] shadow-[0_10px_24px_-6px_rgba(31,29,26,0.14)]',
        accentBtn: isDark
          ? 'bg-[#ece7dc] text-[#191816] hover:bg-[#f5f1e8]'
          : 'bg-[#1f1d1a] text-[#f7f5f0] hover:bg-[#322f2a]',
        accentSoft: isDark
          ? 'bg-[#82ba97]/15 text-[#82ba97]'
          : 'bg-[#e5efe8] text-[#2b5c42]',
        accentText: isDark ? 'text-[#82ba97]' : 'text-[#2b5c42]',
        accentDot: isDark ? 'bg-[#82ba97]' : 'bg-[#2b5c42]',
      },
    }),
    [isDark]
  );

  const antdThemeConfig = useMemo(() => buildAntdTheme(isDark), [isDark]);

  return (
    <ThemeContext.Provider value={theme}>
      <ConfigProvider theme={antdThemeConfig} button={{ autoInsertSpace: false }}>
        <AntdApp>{children}</AntdApp>
      </ConfigProvider>
    </ThemeContext.Provider>
  );
};

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};
