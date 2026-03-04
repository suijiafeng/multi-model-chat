import { useState, type ReactNode } from 'react';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';
import Dialog from './Dialog';
import { Button } from './Controls';

export interface ConfirmDialogProps {
  open: boolean;
  title: ReactNode;
  content?: ReactNode;
  okText?: string;
  cancelText?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

const ConfirmDialog = ({
  open,
  title,
  content,
  okText,
  cancelText,
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const [submitting, setSubmitting] = useState(false);

  const handleConfirm = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onConfirm();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={submitting ? () => {} : onCancel}
      title={title}
      widthClass="max-w-[420px]"
      lightDismiss={false}
      closeOnEsc={!submitting}
      compact
      showCloseButton={false}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button
            onClick={onCancel}
            disabled={submitting}
            autoFocus={danger}
          >
            {cancelText || t('cancel')}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            loading={submitting}
            autoFocus={!danger}
            onClick={handleConfirm}
          >
            {okText || t('confirm')}
          </Button>
        </div>
      }
    >
      {content && (
        <div className={`py-3 text-sm leading-6 text-pretty ${classes.mutedText}`}>
          {content}
        </div>
      )}
    </Dialog>
  );
};

export default ConfirmDialog;
