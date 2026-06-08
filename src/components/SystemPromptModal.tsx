import { useEffect, useState } from 'react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import { estimateTokens } from '../utils/context';
import { Button, Dialog } from './ui';

export interface SystemPromptModalProps {
  isOpen: boolean;
  onClose: () => void;
  value?: string;
  onSave: (prompt: string) => void;
}

const SystemPromptModal = ({ isOpen, onClose, value, onSave }: SystemPromptModalProps) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const [draft, setDraft] = useState(value || '');

  useEffect(() => {
    if (isOpen) setDraft(value || '');
  }, [isOpen, value]);

  const rolePresets = [
    { key: 'review', label: t('sysRole.review.title'), prompt: t('sysRole.review.prompt') },
    { key: 'translate', label: t('sysRole.translate.title'), prompt: t('sysRole.translate.prompt') },
    { key: 'concise', label: t('sysRole.concise.title'), prompt: t('sysRole.concise.prompt') },
  ];

  const isDirty = draft.trim() !== (value || '').trim();

  const handleSave = () => {
    if (!isDirty) {
      onClose();
      return;
    }
    onSave(draft.trim());
    onClose();
  };

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      title={t('systemPrompt')}
      widthClass="max-w-[520px]"
      footer={
        <div className="flex items-center justify-between gap-3">
          {draft.length > 0 ? (
            <span className={`text-xs font-mono tabular-nums ${classes.tertiaryText}`}>
              {t('promptStats', {
                chars: draft.length,
                tokens: estimateTokens(draft),
              })}
            </span>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button onClick={onClose}>{t('cancel')}</Button>
            <Button variant="primary" onClick={handleSave} disabled={!isDirty}>
              {t('save')}
            </Button>
          </div>
        </div>
      }
    >
      <div className="py-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {rolePresets.map((preset) => {
            const isSelected = draft.trim() === preset.prompt.trim();
            return (
              <button
                key={preset.key}
                type="button"
                aria-pressed={isSelected}
                disabled={isSelected}
                onClick={() => setDraft(preset.prompt)}
                className={`min-h-10 rounded-lg px-2 sm:px-3 transition-colors duration-150 disabled:cursor-default ${classes.focusRing} ${
                  isSelected
                    ? `${classes.accentSoft} font-medium`
                    : `${classes.subtle} ${classes.mutedText} ${classes.buttonHover}`
                }`}
              >
                {preset.label}
              </button>
            );
          })}
          {draft && (
            <button
              type="button"
              onClick={() => setDraft('')}
              className={`ml-auto min-h-10 rounded-lg px-2 transition-colors duration-150 ${classes.tertiaryText} ${classes.buttonHover} ${classes.focusRing}`}
            >
              {t('clear')}
            </button>
          )}
        </div>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={6}
          aria-label={t('systemPrompt')}
          placeholder={t('systemPromptPlaceholder')}
          className={`block w-full rounded-[8px] border px-3 py-2.5 text-base sm:text-sm leading-6 outline-none resize-y ${classes.focusRing} ${classes.input} ${classes.themeTransition}`}
        />
      </div>
    </Dialog>
  );
};

export default SystemPromptModal;
