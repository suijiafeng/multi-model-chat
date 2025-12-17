import { createContext, useContext, useState, useEffect, useMemo } from 'react';
import { ConfigProvider, App as AntdApp, theme as antdTheme } from 'antd';

const ThemeContext = createContext();

const FONT_FAMILY = '"SF Pro Display", "PingFang SC", "Helvetica Neue", sans-serif';

// 温润纸感中性色阶（参考 ChatGPT 空间明度层级，去除纯白/纯黑与冷灰）：
// 浅色：侧栏 #f5f4f0 / 画布 #fcfcfb / 气泡次级 #efeee9 / 浮层 #ffffff
// 深色：侧栏 #161614 / 画布 #1e1e1c / 代码块 #141412 / 浮层与气泡 #2a2a27
const buildAntdTheme = (isDark) => ({
  algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
  token: {
    colorPrimary: isDark ? '#8ab4f8' : '#2659b8',
    colorInfo: isDark ? '#8ab4f8' : '#2659b8',
    colorLink: isDark ? '#8ab4f8' : '#2659b8',
    colorTextLightSolid: isDark ? '#181816' : '#fcfcfb',
    colorSuccess: isDark ? '#34d399' : '#047857',
    colorWarning: isDark ? '#fbbf24' : '#d97706',
    colorError: isDark ? '#f87171' : '#b91c1c',
    colorBgBase: isDark ? '#1e1e1c' : '#fcfcfb',
    colorBgContainer: isDark ? '#2a2a27' : '#ffffff',
    colorBgElevated: isDark ? '#2a2a27' : '#ffffff',
    colorBorder: isDark ? 'rgba(244,243,239,0.11)' : 'rgba(24,24,22,0.10)',
    colorText: isDark ? '#f4f3ef' : '#181816',
    colorTextSecondary: isDark ? '#a3a19a' : '#63615b',
    ...(isDark
      ? {
          colorTextDisabled: 'rgba(244,243,239,0.35)',
          colorBgContainerDisabled: '#161614',
        }
      : {}),
    borderRadius: 10,
    borderRadiusLG: 24,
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
      primaryColor: isDark ? '#181816' : '#fcfcfb',
    },
    Modal: {
      borderRadiusLG: 24,
    },
  },
});

export const ThemeProvider = ({ children }) => {
  const [isDark, setIsDark] = useState(() => {
    const savedTheme = localStorage.getItem('isDarkTheme');
    return savedTheme ? JSON.parse(savedTheme) : false;
  });

  useEffect(() => {
    const page = isDark ? '#1e1e1c' : '#fcfcfb';
    const root = document.documentElement;
    localStorage.setItem('isDarkTheme', JSON.stringify(isDark));
    document.body.style.background = page;
    root.style.background = page;
    root.classList.toggle('dark-theme', isDark);
    root.style.colorScheme = isDark ? 'dark' : 'light';
    root.style.setProperty('--cursor-color', isDark ? '#f4f3ef' : '#181816');
    root.style.setProperty('--page-bg', page);
    root.style.setProperty('--ink', isDark ? '#f4f3ef' : '#181816');
    root.style.setProperty('--surface-sidebar', isDark ? '#161614' : '#f5f4f0');
    root.style.setProperty('--surface-subtle', isDark ? '#141412' : '#efeee9');
    root.style.setProperty('--surface-elevated', isDark ? '#2a2a27' : '#ffffff');
    root.style.setProperty('--table-header-bg', isDark ? '#252522' : '#efeee9');
    root.style.setProperty('--table-row-hover', isDark ? '#242421' : '#f5f4ef');
    root.style.setProperty('--shimmer-base', isDark ? '#7d7b74' : '#63615b');
    root.style.setProperty('--shimmer-hi', isDark ? '#f4f3ef' : '#181816');
    root.style.setProperty(
      '--scrollbar-thumb',
      isDark ? 'rgba(244,243,239,0.16)' : 'rgba(24,24,22,0.18)'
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
        themeTransition: 'transition-[background-color,border-color,color,fill,stroke] duration-150 ease-out',
        bg: isDark ? 'bg-[#1e1e1c]' : 'bg-[#fcfcfb]',
        panel: isDark ? 'bg-[#161614]' : 'bg-[#f5f4f0]',
        subtle: isDark ? 'bg-[#141412]' : 'bg-[#efeee9]',
        elevated: isDark ? 'bg-[#2a2a27]' : 'bg-white',
        text: isDark ? 'text-[#f4f3ef]' : 'text-[#181816]',
        bodyText: isDark ? 'text-[#e5e4df]' : 'text-[#2c2b28]',
        mutedText: isDark ? 'text-[#a3a19a]' : 'text-[#63615b]',
        tertiaryText: isDark ? 'text-[#7d7b74]' : 'text-[#87857e]',
        buttonText: isDark ? 'text-[#a3a19a]' : 'text-[#63615b]',
        buttonHover: isDark
          ? 'hover:bg-[#252522] hover:text-[#f4f3ef]'
          : 'hover:bg-[#eae8e2] hover:text-[#181816]',
        input: isDark
          ? 'bg-[#2a2a27] text-[#f4f3ef] border-[rgba(244,243,239,0.11)] placeholder:text-[#7d7b74]'
          : 'bg-white text-[#181816] border-[rgba(24,24,22,0.10)] placeholder:text-[#87857e]',
        border: isDark ? 'border-[rgba(244,243,239,0.11)]' : 'border-[rgba(24,24,22,0.10)]',
        hairline: isDark ? 'border-[rgba(244,243,239,0.06)]' : 'border-[rgba(24,24,22,0.06)]',
        divide: isDark ? 'divide-[rgba(244,243,239,0.06)]' : 'divide-[rgba(24,24,22,0.06)]',
        focusRing: isDark
          ? 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8ab4f8]'
          : 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2659b8]',
        iconBtn: 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]',
        menu: isDark
          ? 'border border-[rgba(244,243,239,0.14)] bg-[#2a2a27] shadow-[0_12px_28px_-6px_rgba(0,0,0,0.48)]'
          : 'border border-[rgba(24,24,22,0.10)] bg-white shadow-[0_10px_24px_-6px_rgba(24,24,22,0.12)]',
        accentBtn: isDark
          ? 'bg-[#ecebe6] text-[#181816] hover:bg-[#f4f3ef]'
          : 'bg-[#1c1b19] text-[#fcfcfb] hover:bg-[#2c2b28]',
        accentSoft: isDark ? 'bg-[#8ab4f8]/15 text-[#8ab4f8]' : 'bg-[#ebf1fa] text-[#2659b8]',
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
