import { useEffect, useRef, useState } from 'react';
import { Dropdown } from 'antd';
import { Ellipsis } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';

// 下拉层挂在 body，避免被消息的滚动容器或预览面板裁切。
const OverflowMenu = ({ label, actions }) => {
  const { classes } = useTheme();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    // 优先关闭菜单，避免同一次 Escape 关闭预览面板或中止流式回复。
    const handleEscape = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    };
    // 点击预览 iframe 时，外层文档收不到指针事件。
    const close = () => setOpen(false);
    document.addEventListener('keydown', handleEscape, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('keydown', handleEscape, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  return (
    <Dropdown
      trigger={['click']}
      placement="bottomRight"
      open={open}
      onOpenChange={setOpen}
      autoFocus
      menu={{
        items: actions.filter(({ run }) => run).map(({ key, label, icon: Icon, run }) => ({
          key,
          label,
          icon: <Icon size={16} strokeWidth={1.6} />,
          className: 'min-h-10',
          onClick: ({ domEvent }) => {
            domEvent.stopPropagation();
            triggerRef.current?.focus({ preventScroll: true });
            run();
          },
        })),
        className: 'min-w-36',
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        title={label}
        className={`inline-flex h-10 w-10 items-center justify-center rounded-[8px] transition-colors ${classes.buttonText} ${classes.buttonHover} ${classes.focusRing}`}
      >
        <Ellipsis size={16} strokeWidth={1.6} />
      </button>
    </Dropdown>
  );
};

export default OverflowMenu;
