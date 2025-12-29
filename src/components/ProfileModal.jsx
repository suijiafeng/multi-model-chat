import { useEffect, useState, useRef } from 'react';
import { Modal, Button, message as antdMessage } from 'antd';
import { Download, Upload, FileJson, Settings, Trash2, ChevronRight, ArrowRightLeft } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import { useUserProfile, userStore } from '../store';
import { updateProfileName } from '../apis/auths';
import {
  clearAllSessions,
  getLegacyLocalSessions,
  migrateLegacyLocalSessionsToCurrent,
} from '../store/db';
import { shouldSubmitOnEnter } from '../utils/ime';

// 个人设置弹窗：昵称修改 + 数据管理（导出全部 / JSON 备份恢复 / 行内二次确认清空全部）。
const ProfileModal = ({ isOpen, onClose, onChatsCleared, onChatsUpdated, onOpenModelSettings }) => {
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
  const profile = useUserProfile();
  const [nameDraft, setNameDraft] = useState(profile?.name || '');
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [legacyCount, setLegacyCount] = useState(0);
  const [migratingLegacy, setMigratingLegacy] = useState(false);
  const importInputRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      setNameDraft(userStore.userProfile?.name || '');
      setConfirmingClear(false);
      getLegacyLocalSessions()
        .then(({ count }) => setLegacyCount(count))
        .catch(() => setLegacyCount(0));
    }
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
    setConfirmingClear(false);
    onClose();
    onChatsCleared?.();
  };

  const handleMigrateLegacy = async () => {
    if (migratingLegacy) return;
    setMigratingLegacy(true);
    try {
      const res = await migrateLegacyLocalSessionsToCurrent();
      setLegacyCount(0);
      antdMessage.success(
        t('migrateLegacySuccess', {
          sessions: res?.migratedSessions ?? 0,
          messages: res?.migratedMessages ?? 0,
        })
      );
      onChatsUpdated?.();
    } catch (error) {
      antdMessage.error(error.message || t('somethingWentWrong'));
    } finally {
      setMigratingLegacy(false);
    }
  };

  const handleExportLegacy = async () => {
    try {
      const { exportLegacyLocalSessionsAsJson } = await import('../utils/backup');
      const count = await exportLegacyLocalSessionsAsJson();
      if (!count) antdMessage.info(t('legacyExportEmpty'));
    } catch (error) {
      antdMessage.error(t('exportFailed', { msg: error.message }));
    }
  };

  const dataActionRowClass = `flex w-full items-center gap-2.5 px-1.5 py-3 text-sm transition-colors duration-150 ease-out rounded-lg ${classes.text} ${classes.buttonHover}`;
  const initials = (profile?.name || profile?.email || 'U').slice(0, 2).toUpperCase();

  return (
    <Modal
      open={isOpen}
      onCancel={onClose}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button type="primary" loading={saving} onClick={handleSave}>
            {t('save')}
          </Button>
        </div>
      }
      title={<span className="text-base font-semibold">{t('profile')}</span>}
      destroyOnHidden
      width={460}
      className={isDark ? 'settings-modal settings-modal-dark' : 'settings-modal settings-modal-light'}
      wrapClassName={isDark ? 'settings-modal-wrap settings-modal-wrap-dark' : 'settings-modal-wrap'}
    >
      <div className="flex flex-col gap-5 py-4">
        {/* 身份信息区：暖陶色圆形头像 + 可编辑昵称 + 纯文本只读邮箱 */}
        <div className="flex items-center gap-3.5">
          {profile?.profile_image_url ? (
            <img
              src={profile.profile_image_url}
              alt=""
              className="h-12 w-12 rounded-full object-cover shrink-0"
            />
          ) : (
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#b45309] text-sm font-semibold text-white">
              {initials}
            </div>
          )}
          <div className="flex-1 min-w-0 space-y-1">
            <input
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (shouldSubmitOnEnter(e)) handleSave();
              }}
              aria-label={t('nickname')}
              placeholder={t('Enter Your Full Name')}
              className={`h-9 w-full rounded-[10px] border px-2.5 text-sm font-medium outline-none ${classes.focusRing} ${classes.input} ${classes.themeTransition}`}
            />
            {profile?.email && (
              <div className={`truncate px-0.5 text-xs select-all ${classes.mutedText}`}>
                {profile.email}
              </div>
            )}
          </div>
        </div>

        {/* 发丝线分组动作行 */}
        {legacyCount > 0 && (
          <div className={`rounded-xl border p-3.5 space-y-2.5 ${classes.hairline} ${classes.panel}`}>
            <div className="text-xs font-medium">{t('legacyDataFound', { count: legacyCount })}</div>
            <p className={`text-xs leading-5 ${classes.mutedText}`}>{t('legacyDataLandingHint')}</p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={migratingLegacy}
                onClick={handleMigrateLegacy}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 ${classes.accentBtn} disabled:opacity-50`}
              >
                <ArrowRightLeft size={13} strokeWidth={1.6} />
                <span>{t('migrateLegacyNow')}</span>
              </button>
              <button
                type="button"
                onClick={handleExportLegacy}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 ${classes.border} ${classes.text} ${classes.buttonHover}`}
              >
                <Download size={13} strokeWidth={1.6} />
                <span>{t('exportLegacyJson')}</span>
              </button>
            </div>
          </div>
        )}

        <div className={`border-y divide-y ${classes.hairline} ${classes.divide}`}>
          <button
            type="button"
            onClick={onOpenModelSettings}
            className={`flex w-full items-center justify-between px-1.5 py-3 text-sm transition-colors duration-150 ease-out rounded-lg ${classes.text} ${classes.buttonHover}`}
          >
            <span className="flex items-center gap-2.5">
              <Settings size={16} strokeWidth={1.6} className={classes.mutedText} />
              <span>{t('settings')}</span>
            </span>
            <ChevronRight size={15} strokeWidth={1.6} className={classes.tertiaryText} />
          </button>

          <button type="button" onClick={handleExportAll} className={dataActionRowClass}>
            <Download size={16} strokeWidth={1.6} className={classes.mutedText} />
            <span>{t('exportAll')}</span>
          </button>

          <button type="button" onClick={handleExportJson} className={dataActionRowClass}>
            <FileJson size={16} strokeWidth={1.6} className={classes.mutedText} />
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
            className={`${dataActionRowClass} disabled:opacity-50`}
          >
            <Upload size={16} strokeWidth={1.6} className={classes.mutedText} />
            <span>{t('importBackupJson')}</span>
          </button>

          <div className="px-1.5 py-3">
            {!confirmingClear ? (
              <button
                type="button"
                onClick={() => setConfirmingClear(true)}
                className={`flex w-full items-center gap-2.5 text-sm transition-colors duration-150 ease-out ${
                  isDark ? 'text-red-400 hover:text-red-300' : 'text-red-600 hover:text-red-700'
                }`}
              >
                <Trash2 size={16} strokeWidth={1.6} />
                <span>{t('clearAll')}</span>
              </button>
            ) : (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className={isDark ? 'text-red-400' : 'text-red-600'}>
                  {t('clearAllInlineConfirm')}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfirmingClear(false)}
                    className={`rounded-lg border px-2.5 py-1 ${classes.border} ${classes.text} ${classes.buttonHover}`}
                  >
                    {t('cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={handleClearAll}
                    className="rounded-lg bg-red-600 px-2.5 py-1 font-medium text-white hover:bg-red-700"
                  >
                    {t('confirmClear')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default ProfileModal;
