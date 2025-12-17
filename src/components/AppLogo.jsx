/**
 * 品牌标识：克制的单色双层对话折角几何线条。
 * 几何与 public/favicon.svg 一致。改这里请同步改那边。
 */
export const LogoMark = ({ size = 22, className = '' }) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    role="img"
    aria-label="logo"
  >
    <path d="M5 7.5A3.5 3.5 0 0 1 8.5 4h7A3.5 3.5 0 0 1 19 7.5v5a3.5 3.5 0 0 1-3.5 3.5H10l-4 3.5V16A3.5 3.5 0 0 1 5 12.5z" />
    <path d="M9 9.5h6" />
    <path d="M9 12.5h4" />
  </svg>
);

const AppLogo = ({ name }) => (
  <div className="flex items-center gap-2.5 min-w-0">
    <LogoMark size={20} className="shrink-0" />
    {name && <div className="truncate text-sm font-semibold tracking-tight">{name}</div>}
  </div>
);

export default AppLogo;
