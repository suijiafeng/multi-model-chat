// 在 React 挂载之前就把背景色定下来，避免刷新时先出现默认色，
// 再被 ThemeContext 的过渡动画"闪"一下切到真正的主题色。
// 独立成外部文件是为了兼容 CSP script-src 'self'（不允许内联脚本）。
(function () {
  try {
    var isDark = Boolean(JSON.parse(localStorage.getItem('isDarkTheme') || 'false'));
    var page = isDark ? '#191816' : '#f7f5f0';
    var scheme = isDark ? 'dark' : 'light';
    document.documentElement.style.background = page;
    if (isDark) document.documentElement.classList.add('dark-theme');
    document.documentElement.style.colorScheme = scheme;
    var schemeMeta = document.querySelector('meta[name="color-scheme"]');
    if (schemeMeta) schemeMeta.setAttribute('content', scheme);
    var themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) themeMeta.setAttribute('content', page);
  } catch {
    // 读取失败按浅色主题处理，不影响后续 React 正常接管
  }
})();
