import { useEffect, useState, useRef } from 'react';
import { Modal, Popconfirm, message as antdMessage } from 'antd';
import { Download, Upload, FileJson, Settings, Trash2 } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import { userStore } from '../store';
import { updateProfileName } from '../apis/auths';
import { clearAllSessions } from '../store/db';
import { shouldSubmitOnEnter } from '../utils/ime';

// 个人设置弹窗：昵称修改 + 数据管理（导出全部 / 清空全部）。
// 账号邮箱只读展示；改名按登录形态分别持久化（见 apis/auths.js updateProfileName）。
const ProfileModal = ({ isOpen, onClose, onChatsCleared, onChatsUpdated, onOpenModelSettings }) => {
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
  const profile = userStore.userProfile;
  const [nameDraft, setNameDraft] = useState(profile?.name || '');
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const importInputRef = useRef(null);

  useEffect(() => {
    if (isOpen) setNameDraft(userStore.userProfile?.name || '');
  }, [isOpen]);

  const handleSave = async () => {
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      antdMessage.warning(t('nicknameRequired'));
      return;
    }
    setSaving(true);
    try {
      await updateProfileName(trimmed);
      userStore.setUser({ ...userStore.userProfile, name: trimmed });
      antdMessage.success(t('profileSaved'));
      onClose();
    } catch (error) {
      antdMessage.error(error.message || t('somethingWentWrong'));
    } finally {
      setSaving(false);
    }
  };

  const handleExportAll = async () => {
    try {
      const { exportAllSessionsAsMarkdown } = await import('../utils/exportMarkdown');
      const count = await exportAllSessionsAsMarkdown();
      if (!count) antdMessage.info(t('noExportData'));
    } catch (error) {
      antdMessage.error(t('exportFailed', { msg: error.message }));
    }
  };

  const handleExportJson = async () => {
    try {
      const { exportAllSessionsAsJson } = await import('../utils/backup');
      const count = await exportAllSessionsAsJson();
      if (!count) antdMessage.info(t('noExportData'));
    } catch (error) {
      antdMessage.error(t('exportFailed', { msg: error.message }));
    }
  };

  const handleImportJson = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      const { importSessionsFromJson } = await import('../utils/backup');
      const result = await importSessionsFromJson(file);
      antdMessage.success(
        t('importSuccess', {
          sessions: result?.importedSessions ?? 0,
          messages: result?.importedMessages ?? 0,
        })
      );
      onChatsUpdated?.();
    } catch (error) {
      antdMessage.error(t('importFailed', { msg: error.message }));
    } finally {
      setImporting(false);
    }
  };

  const handleClearAll = async () => {
    await clearAllSessions();
    antdMessage.success(t('cleared'));
    onClose();
    onChatsCleared?.();
  };

  const dataActionRowClass = `flex w-full items-center gap-2.5 px-1 py-2.5 text-sm transition-colors duration-150 ease-out ${
    isDark ? 'text-zinc-200 hover:bg-white/5' : 'text-zinc-700 hover:bg-zinc-100/80'
  }`;

  return (
    <Modal
      open={isOpen}
      onCancel={onClose}
      onOk={handleSave}
      okText={t('save')}
      cancelText={t('cancel')}
      confirmLoading={saving}
      title={t('profile')}
      destroyOnHidden
      className={isDark ? 'settings-modal settings-modal-dark' : 'settings-modal settings-modal-light'}
      wrapClassName={isDark ? 'settings-modal-wrap settings-modal-wrap-dark' : 'settings-modal-wrap'}
    >
      <div className="flex flex-col gap-5 py-1">
        {/* 账号信息 */}
        <div>
          <div className={`mb-2 text-sm font-medium ${classes.mutedText}`}>{t('Email')}</div>
          <div className={`rounded-md border px-3 py-2 text-sm select-all ${classes.border} ${classes.mutedText}`}>
            {profile?.email}
          </div>
        </div>

        {/* 昵称 */}
        <div>
          <div className={`mb-2 text-sm font-medium ${classes.mutedText}`}>{t('nickname')}</div>
          <input
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (shouldSubmitOnEnter(e)) handleSave();
            }}
            placeholder={t('Enter Your Full Name')}
            className={`w-full rounded-md border px-3 py-2 text-sm outline-none ${classes.input} ${classes.themeTransition}`}
          />
        </div>

        <button type="button" onClick={onOpenModelSettings} className={dataActionRowClass}>
          <Settings size={16} strokeWidth={1.75} />
          <span>{t('settings')}</span>
        </button>

        {/* 数据管理 */}
        <div>
          <div className={`mb-2 text-sm font-medium ${classes.mutedText}`}>{t('dataManagement')}</div>
          <div className="flex flex-col gap-2">
            <div className={`divide-y border-y ${classes.divide} ${classes.border}`}>
            <button type="button" onClick={handleExportAll} className={dataActionRowClass}>
              <Download size={16} strokeWidth={1.75} />
              <span>{t('exportAll')}</span>
            </button>
            <button type="button" onClick={handleExportJson} className={dataActionRowClass}>
              <FileJson size={16} strokeWidth={1.75} />
              <span>{t('exportBackupJson')}</span>
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleImportJson}
            />
            <button
              type="button"
              disabled={importing}
              onClick={() => importInputRef.current?.click()}
              className={dataActionRowClass}
            >
              <Upload size={16} strokeWidth={1.75} />
              <span>{t('importBackupJson')}</span>
            </button>
            <Popconfirm
              title={t('clearAllConfirm')}
              okText={t('delete')}
              cancelText={t('cancel')}
              okButtonProps={{ danger: true }}
              onConfirm={handleClearAll}
            >
              <button
                type="button"
                className={`flex w-full items-center gap-2.5 px-1 py-2.5 text-sm transition-colors duration-150 ease-out ${
                  isDark ? 'text-red-300 hover:bg-red-500/10' : 'text-red-600 hover:bg-red-50'
                }`}
              >
                <Trash2 size={16} strokeWidth={1.75} />
                <span>{t('clearAll')}</span>
              </button>
            </Popconfirm>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default ProfileModal;
