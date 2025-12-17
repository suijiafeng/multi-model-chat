import { useEffect, useState } from 'react';
import { Modal, Button } from 'antd';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import { estimateTokens } from '../utils/context';

// 每会话系统提示词编辑弹窗：带预设角色快捷按钮与实时字数 / token 估算
const SystemPromptModal = ({ isOpen, onClose, value, onSave }) => {
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
  const [draft, setDraft] = useState(value || '');

  // 每次打开时用最新的已保存值重置草稿，关闭不保存的改动不残留
  useEffect(() => {
    if (isOpen) setDraft(value || '');
  }, [isOpen, value]);

  const rolePresets = [
    { key: 'review', label: t('sysRole.review.title'), prompt: t('sysRole.review.prompt') },
    { key: 'translate', label: t('sysRole.translate.title'), prompt: t('sysRole.translate.prompt') },
    { key: 'concise', label: t('sysRole.concise.title'), prompt: t('sysRole.concise.prompt') },
  ];

  const handleSave = () => {
    onSave(draft.trim());
    onClose();
  };

  return (
    <Modal
      open={isOpen}
      onCancel={onClose}
      title={
        <div>
          <div className="text-base font-semibold">{t('systemPrompt')}</div>
          <div className={`mt-0.5 text-xs font-normal ${classes.mutedText}`}>
            {t('systemPromptHint')}
          </div>
        </div>
      }
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className={`text-xs font-mono tabular-nums ${classes.tertiaryText}`}>
            {t('promptStats', {
              chars: draft.length,
              tokens: estimateTokens(draft),
            })}
          </span>
          <div className="flex items-center gap-2">
            <Button onClick={onClose}>{t('cancel')}</Button>
            <Button type="primary" onClick={handleSave}>
              {t('save')}
            </Button>
          </div>
        </div>
      }
      destroyOnHidden
      width={520}
      className={isDark ? 'settings-modal settings-modal-dark' : 'settings-modal settings-modal-light'}
      wrapClassName={isDark ? 'settings-modal-wrap settings-modal-wrap-dark' : 'settings-modal-wrap'}
    >
      <div className="py-4 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {rolePresets.map((preset) => (
            <button
              key={preset.key}
              type="button"
              onClick={() => setDraft(preset.prompt)}
              className={`rounded-lg px-2.5 py-1 transition-colors duration-150 ${classes.subtle} ${classes.mutedText} ${classes.buttonHover}`}
            >
              {preset.label}
            </button>
          ))}
          {draft && (
            <button
              type="button"
              onClick={() => setDraft('')}
              className={`ml-auto rounded-lg px-2.5 py-1 transition-colors duration-150 ${classes.tertiaryText} ${classes.buttonHover}`}
            >
              {t('clear')}
            </button>
          )}
        </div>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={6}
          placeholder={t('systemPromptPlaceholder')}
          className={`w-full rounded-xl border px-3.5 py-2.5 text-sm leading-6 outline-none resize-y ${classes.focusRing} ${classes.input} ${classes.themeTransition}`}
        />
      </div>
    </Modal>
  );
};

export default SystemPromptModal;
