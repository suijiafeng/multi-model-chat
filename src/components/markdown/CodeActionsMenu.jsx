import { Download, RotateCw, WrapText } from 'lucide-react';
import { useLanguage } from '../../hooks';
import OverflowMenu from '../OverflowMenu';

const CodeActionsMenu = ({ onDownload, onToggleWrap, wrapped, onReload }) => {
  const { t } = useLanguage();
  const actions = [
    { key: 'wrap', label: t(wrapped ? 'codeNoWrap' : 'codeWrap'), icon: WrapText, run: onToggleWrap },
    { key: 'reload', label: t('artifactReloadPreview'), icon: RotateCw, run: onReload },
    { key: 'download', label: t('download'), icon: Download, run: onDownload },
  ];

  return <OverflowMenu label={t('moreActions')} actions={actions} />;
};

export default CodeActionsMenu;
