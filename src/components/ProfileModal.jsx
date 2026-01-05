import { useEffect, useState, useRef } from 'react';
import { Modal, Button, message as antdMessage } from 'antd';
import { Download, Upload, FileJson, Settings, Trash2, ChevronRight, ShieldCheck, KeyRound } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import { useUserProfile, userStore } from '../store';
import { updateProfileName } from '../apis/auths';
import { clearAllSessions } from '../store/db';
import { isServerAccountSession, wipeCurrentAccountConfig } from '../store/llmConfig';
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
  const [confirmingWipeKeys, setConfirmingWipeKeys] = useState(false);
  const importInputRef = useRef(null);
  const isHosted = isServerAccountSession();

  useEffect(() => {
    if (isOpen) {
      setNameDraft(userStore.userProfile?.name || '');
      setConfirmingClear(false);
      setConfirmingWipeKeys(false);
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

  const handleWipeLocalKeys = () => {
    wipeCurrentAccountConfig();
    setConfirmingWipeKeys(false);
    antdMessage.success(t('localKeysWiped'));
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
              referrerPolicy="no-referrer"
              className="h-12 w-12 rounded-full object-cover shrink-0"
            />
          ) : (
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#a34f1d] text-sm font-semibold text-[#f7f5f0]">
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

        {/* 隐私与存储状态说明（如实展示本地加密或服务端托管形态） */}
        <div
          className={`flex items-start gap-2.5 rounded-[10px] border px-3 py-2.5 text-xs leading-5 ${classes.panel} ${classes.border}`}
        >
          <ShieldCheck size={15} strokeWidth={1.6} className={`mt-0.5 shrink-0 ${classes.accentText}`} />
          <div className="min-w-0 space-y-0.5">
            <div className={`font-medium ${classes.text}`}>
              {isHosted ? t('privacyHostedTitle') : t('privacyLocalTitle')}
            </div>
            <div className={classes.mutedText}>
              {isHosted ? t('privacyHostedDesc') : t('privacyLocalDesc')}
            </div>
          </div>
        </div>

        {/* 发丝线分组动作行 */}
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

          {!isHosted && (
            <div className="px-1.5 py-3">
              {!confirmingWipeKeys ? (
                <button
                  type="button"
                  onClick={() => setConfirmingWipeKeys(true)}
                  className={`flex w-full items-center gap-2.5 text-sm transition-colors duration-150 ease-out ${classes.text} ${
                    isDark ? 'hover:text-[#e2b969]' : 'hover:text-[#8a5b14]'
                  }`}
                >
                  <KeyRound size={16} strokeWidth={1.6} className={classes.mutedText} />
                  <span>{t('wipeLocalKeys')}</span>
                </button>
              ) : (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className={isDark ? 'text-[#e2b969]' : 'text-[#8a5b14]'}>
                    {t('wipeLocalKeysConfirm')}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmingWipeKeys(false)}
                      className={`rounded-[8px] border px-2.5 py-1 ${classes.border} ${classes.text} ${classes.buttonHover}`}
                    >
                      {t('cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={handleWipeLocalKeys}
                      className="rounded-[8px] bg-[#8a5b14] px-2.5 py-1 font-medium text-[#f7f5f0] hover:opacity-90"
                    >
                      {t('confirmClear')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="px-1.5 py-3">
            {!confirmingClear ? (
              <button
                type="button"
                onClick={() => setConfirmingClear(true)}
                className={`flex w-full items-center gap-2.5 text-sm transition-colors duration-150 ease-out ${
                  isDark ? 'text-[#e58f82] hover:opacity-85' : 'text-[#9e3528] hover:opacity-85'
                }`}
              >
                <Trash2 size={16} strokeWidth={1.6} />
                <span>{t('clearAll')}</span>
              </button>
            ) : (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className={isDark ? 'text-[#e58f82]' : 'text-[#9e3528]'}>
                  {t('clearAllInlineConfirm')}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfirmingClear(false)}
                    className={`rounded-[8px] border px-2.5 py-1 ${classes.border} ${classes.text} ${classes.buttonHover}`}
                  >
                    {t('cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={handleClearAll}
                    className="rounded-[8px] bg-[#9e3528] px-2.5 py-1 font-medium text-[#f7f5f0] hover:opacity-90"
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
