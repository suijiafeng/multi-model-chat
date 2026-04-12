/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  // 主题是手动切换（ThemeContext 往 <html> 挂 .dark-theme），不是系统偏好。
  // 不配这项的话 dark: 会走 prefers-color-scheme，跟的是操作系统而非应用主题。
  darkMode: ['selector', '.dark-theme'],
  theme: {
    // Operate 模式固定字号阶梯（封禁 <12px；移动端输入使用 base 16px 防 iOS 缩放）
    fontSize: {
      xs: ['12px', '18px'],     // 辅助信息、元标签、计数、徽标
      code: ['13px', '22px'],   // 代码与等宽模型列表
      sm: ['14px', '22px'],     // 控件、导航项、按钮、弹窗正文
      body: ['15px', '26px'],   // 对话正文与 Markdown 阅读
      base: ['16px', '26px'],   // 移动端防缩放输入框与大号标签
      lg: ['18px', '28px'],     // 小节标题
      xl: ['20px', '30px'],     // 二级标题
      '2xl': ['24px', '32px'],  // 页面/卡片主标题
      '3xl': ['28px', '36px'],  // 欢迎标题
      '4xl': ['36px', '44px'],  // 桌面登录主视觉
      '5xl': ['48px', '56px'],
      '6xl': ['60px', '68px'],
    },
    extend: {
      borderRadius: {
        control: '8px',
        card: '10px',
        menu: '14px',
        modal: '16px',
        composer: '18px',
      },
      animation: {
        'spin-slow': 'spin 2s linear infinite',
      },
    },
  },
  plugins: [],
};
