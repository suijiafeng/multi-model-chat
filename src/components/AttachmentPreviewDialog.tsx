import { Check, Copy, FileText, TriangleAlert } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import { useCopyFeedback } from '../hooks/useCopyFeedback';
import { formatFileSize } from '../utils/attachments';
import type { FileAttachment } from '../types';
import { Button, Dialog } from './ui';

export interface AttachmentPreviewDialogProps {
  attachment: FileAttachment | null;
  onClose: () => void;
}

const AttachmentPreviewDialog = ({ attachment, onClose }: AttachmentPreviewDialogProps) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const { copied, copy } = useCopyFeedback();

  return (
    <Dialog
      open={Boolean(attachment)}
      onClose={onClose}
      title={attachment?.name || t('attachmentPreview')}
      widthClass="max-w-[min(92vw,720px)]"
      footer={
        attachment ? (
          <div className="flex items-center justify-between gap-2">
            <span className={`inline-flex items-center gap-1.5 text-xs font-mono tabular-nums ${classes.tertiaryText}`}>
              <FileText size={13} strokeWidth={1.6} />
              <span>{formatFileSize(attachment.size)}</span>
              <span>·</span>
              <span>{attachment.textContent.length.toLocaleString()} {t('charsUnit')}</span>
            </span>
            <span className="flex items-center gap-2">
              <Button
                size="sm"
                icon={copied ? <Check size={14} strokeWidth={1.6} /> : <Copy size={14} strokeWidth={1.6} />}
                onClick={() => void copy(attachment.textContent)}
              >
                {copied ? t('codeCopied') : t('copy')}
              </Button>
              <Button size="sm" onClick={onClose}>
                {t('close')}
              </Button>
            </span>
          </div>
        ) : undefined
      }
    >
      {attachment && (
        <div className="py-3 space-y-3">
          {attachment.truncated && (
            <div
              role="status"
              className={`flex items-center gap-2 rounded-[10px] border px-3 py-2 text-xs leading-5 ${classes.warnNotice}`}
            >
              <TriangleAlert size={14} strokeWidth={1.6} className="shrink-0" />
              <span>{t('attachmentTruncatedNotice')}</span>
            </div>
          )}
          <pre
            className={`max-h-[60dvh] overflow-auto rounded-[10px] border p-3.5 text-xs font-mono leading-6 whitespace-pre-wrap break-words ${classes.subtle} ${classes.hairline} ${classes.bodyText}`}
          >
            {attachment.textContent}
          </pre>
        </div>
      )}
    </Dialog>
  );
};

export default AttachmentPreviewDialog;
