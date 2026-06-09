import { useEffect, useLayoutEffect, useState, useRef, type ChangeEvent } from 'react';
import {
  ChevronRight,
  Cpu,
  Database,
  Download,
  FileJson,
  KeyRound,
  Lock,
  Settings,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import { useUserProfile, userStore } from '../store';
import { changePassword, updateProfileName } from '../apis/auths';
import { clearAllSessions } from '../store/db';
import { isServerAccountSession, wipeCurrentAccountConfig } from '../store/llmConfig';
import { shouldSubmitOnEnter } from '../utils/ime';
import { toast } from '../utils/toast';
import { getErrorMessage } from '../types';
import { Button, ConfirmDialog, Dialog, Input, PasswordInput, SegmentedRadio } from './ui';

type ProfilePane = 'general' | 'security' | 'data';

interface ModalNotice {
  kind: 'error' | 'warning' | 'info' | 'success';
  text: string;
}

export interface ProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenSettings?: () => void;
  sessionCount?: number;
  onChatsCleared?: () => void;
  onChatsUpdated?: () => void;
}

const MIN_PASSWORD_LENGTH = 6;

const SETTINGS_SHORTCUT_HINT = (() => {
  if (typeof navigator === 'undefined') return '';
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const isApple = /Mac|iPhone|iPad|iPod|macOS|iOS/i.test(nav.userAgentData?.platform || navigator.userAgent || '');
  return isApple ? '⌘,' : 'Ctrl+,';
})();

const ProfileModal = ({
  isOpen,
  onClose,
  onOpenSettings,
  sessionCount,
  onChatsCleared,
  onChatsUpdated,
}: ProfileModalProps) => {
  const { classes, isDark, setTheme } = useTheme();
  const { t, language, changeLanguage } = useLanguage();
  const profile = useUserProfile();
  const [activePane, setActivePane] = useState<ProfilePane>('general');
  const [nameDraft, setNameDraft] = useState(profile?.name || '');
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pendingAction, setPendingAction] = useState<'keys' | 'chats' | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [notice, setNotice] = useState<ModalNotice | null>(null);
  const confirmationRef = useRef<HTMLDivElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const pendingOpenSettingsRef = useRef(false);
  const isHosted = isServerAccountSession();

  useEffect(() => {
    if (isOpen) {
      pendingOpenSettingsRef.current = false;
      setActivePane('general');
      setNameDraft(userStore.userProfile?.name || '');
      setPendingAction(null);
      setDiscardOpen(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice(null);
    }
  }, [isOpen]);

  useLayoutEffect(() => {
    if (pendingAction) confirmationRef.current?.scrollIntoView({ block: 'nearest' });
  }, [pendingAction]);

  const trimmedNickname = nameDraft.trim();
  const nicknameDirty = trimmedNickname !== (profile?.name || '').trim();
  const canSaveNickname = nicknameDirty && Boolean(trimmedNickname);
  const noSessions = sessionCount === 0;
  const passwordHintError =
    newPassword && newPassword.length < MIN_PASSWORD_LENGTH
      ? t('passwordTooShort')
      : newPassword && currentPassword && newPassword === currentPassword
        ? t('newPasswordSameAsCurrent')
        : confirmPassword && newPassword !== confirmPassword
          ? t('newPasswordMismatch')
          : '';
  const canSubmitPassword = Boolean(
    currentPassword &&
      newPassword.length >= MIN_PASSWORD_LENGTH &&
      confirmPassword === newPassword &&
      newPassword !== currentPassword &&
      !changingPassword
  );

  const selectPane = (next: ProfilePane) => {
    setActivePane(next);
    setPendingAction(null);
    setNotice(null);
  };

  const handleRequestClose = () => {
    if (nicknameDirty) {
      pendingOpenSettingsRef.current = false;
      setDiscardOpen(true);
      return;
    }
    onClose();
  };

  const handleOpenSettings = () => {
    if (!onOpenSettings) return;
    if (nicknameDirty) {
      pendingOpenSettingsRef.current = true;
      setDiscardOpen(true);
      return;
    }
    onClose();
    onOpenSettings();
  };

  const runAction = async (
    fn: () => Promise<void>,
    formatError: (error: unknown) => string = (error) =>
      getErrorMessage(error, t('somethingWentWrong'))
  ) => {
    setNotice(null);
    try {
      await fn();
    } catch (error: unknown) {
      setNotice({ kind: 'error', text: formatError(error) });
    }
  };

  const handleSave = async () => {
    if (!canSaveNickname) return;
    setSaving(true);
    try {
      await runAction(async () => {
        await updateProfileName(trimmedNickname);
        if (userStore.userProfile) {
          userStore.setUser({ ...userStore.userProfile, name: trimmedNickname });
        }
        toast.success(t('profileSaved'));
        onClose();
      });
    } finally {
      setSaving(false);
    }
  };

  const handleExport = (run: () => Promise<number>) =>
    runAction(
      async () => {
        if (!(await run())) setNotice({ kind: 'info', text: t('noExportData') });
      },
      (error) => t('exportFailed', { msg: getErrorMessage(error) })
    );

  const handleExportAll = () =>
    handleExport(async () => (await import('../utils/exportMarkdown')).exportAllSessionsAsMarkdown());

  const handleExportJson = () =>
    handleExport(async () => (await import('../utils/backup')).exportAllSessionsAsJson());

  const handleImportJson = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      await runAction(
        async () => {
          const { importSessionsFromJson } = await import('../utils/backup');
          const result = await importSessionsFromJson(file);
          setNotice({
            kind: 'success',
            text: t('importSuccess', {
              sessions: result?.importedSessions ?? 0,
              messages: result?.importedMessages ?? 0,
            }),
          });
          onChatsUpdated?.();
        },
        (error) => t('importFailed', { msg: getErrorMessage(error) })
      );
    } finally {
      setImporting(false);
    }
  };

  const handleClearAll = () =>
    runAction(async () => {
      await clearAllSessions();
      toast.success(t('cleared'));
      setPendingAction(null);
      onClose();
      onChatsCleared?.();
    });

  const handleWipeLocalKeys = () => {
    wipeCurrentAccountConfig();
    setPendingAction(null);
    setNotice({ kind: 'success', text: t('localKeysWiped') });
  };

  const handleChangePassword = async () => {
    if (!canSubmitPassword) return;
    setChangingPassword(true);
    try {
      await runAction(async () => {
        const result = await changePassword({ currentPassword, newPassword });
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        const message =
          result.revokedSessions > 0
            ? t('passwordChangedRevoked', { count: result.revokedSessions })
            : t('passwordChanged');
        setNotice({ kind: 'success', text: message });
        toast.success(message);
      });
    } finally {
      setChangingPassword(false);
    }
  };

  const navItemClass = (active: boolean) =>
    `flex items-center gap-2 rounded-[8px] px-2.5 text-sm transition-colors duration-150 ease-out ${classes.focusRing} ${
      active
        ? `${classes.accentSoft} font-semibold`
        : `font-medium ${classes.mutedText} ${classes.buttonHover}`
    }`;
  const actionRowClass = `flex w-full min-h-11 sm:min-h-10 items-center gap-2.5 rounded-[8px] px-2 py-2 text-left text-sm transition-colors duration-150 ease-out ${classes.buttonHover} ${classes.focusRing}`;
  const initials = (profile?.name || profile?.email || 'U').slice(0, 2).toUpperCase();
  const encryptionLabel = isHosted ? t('privacyHostedTitle') : t('privacyLocalTitle');

  const noticeClass =
    notice?.kind === 'error'
      ? classes.errorNotice
      : notice?.kind === 'warning'
        ? classes.warnNotice
        : `${classes.border} ${classes.subtle} ${classes.text}`;

  const navItems: { id: ProfilePane; label: string; icon: typeof Settings }[] = [
    { id: 'general', label: t('profileGeneral'), icon: Settings },
    { id: 'security', label: t('profileSecurity'), icon: Lock },
    { id: 'data', label: t('profileData'), icon: Database },
  ];

  return (
    <>
      <Dialog
        open={isOpen}
        onClose={handleRequestClose}
        lightDismiss={!nicknameDirty}
        closeOnEsc={!nicknameDirty}
        onCancelBlocked={handleRequestClose}
        splitBody
        title={t('profile')}
        widthClass="max-w-[660px]"
        footer={
          nicknameDirty ? (
            <div className="flex items-center justify-end gap-2">
              <Button onClick={handleRequestClose}>{t('cancel')}</Button>
              <Button variant="primary" loading={saving} disabled={!canSaveNickname} onClick={() => void handleSave()}>
                {t('save')}
              </Button>
            </div>
          ) : undefined
        }
      >
        <div className="flex min-h-0 flex-col sm:flex-row sm:h-[min(64dvh,364px)]">
          {/* Split navigation rail */}
          <nav
            aria-label={t('profile')}
            className={`shrink-0 flex flex-col gap-1 p-2 sm:p-2.5 sm:w-[212px] border-b sm:border-b-0 sm:border-r ${classes.panel} ${classes.hairline}`}
          >
            <div className="grid grid-cols-3 gap-1 sm:flex sm:flex-col">
              {navItems.map(({ id, label, icon: Icon }) => {
                const isActive = activePane === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => selectPane(id)}
                    className={`h-10 sm:h-9 justify-center sm:justify-start ${navItemClass(isActive)}`}
                  >
                    <Icon size={15} strokeWidth={1.6} className="shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>

            {onOpenSettings && (
              <>
                <div className={`hidden sm:block my-1.5 mx-1 border-t ${classes.hairline}`} />
                <button
                  type="button"
                  onClick={handleOpenSettings}
                  className={`hidden sm:flex h-9 w-full justify-between ${navItemClass(false)}`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Cpu size={15} strokeWidth={1.6} className="shrink-0" />
                    <span className="truncate">{t('settings')}</span>
                  </span>
                  <span className="flex items-center gap-1 shrink-0">
                    {SETTINGS_SHORTCUT_HINT && (
                      <kbd className={`font-mono text-[11px] font-normal px-1 py-0.5 rounded-[4px] ${classes.subtle} ${classes.tertiaryText}`}>
                        {SETTINGS_SHORTCUT_HINT}
                      </kbd>
                    )}
                    <ChevronRight size={13} strokeWidth={1.6} className={classes.tertiaryText} />
                  </span>
                </button>
              </>
            )}

            <div
              title="AES-256-GCM"
              className={`hidden sm:flex mt-auto items-center gap-1.5 px-2.5 pt-2 pb-1 text-xs leading-snug ${classes.tertiaryText}`}
            >
              <ShieldCheck size={13} strokeWidth={1.6} className="shrink-0" />
              <span>{encryptionLabel}</span>
            </div>
          </nav>

          {/* Active pane */}
          <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain p-4 sm:p-6">
            {notice && (
              <div
                role={notice.kind === 'error' || notice.kind === 'warning' ? 'alert' : 'status'}
                className={`mb-4 rounded-[10px] border px-3 py-2 text-xs leading-5 ${noticeClass}`}
              >
                {notice.text}
              </div>
            )}

            {activePane === 'general' && (
              <div className="flex flex-col gap-5">
                <section
                  aria-label={t('accountSection')}
                  className={`flex items-center gap-3.5 pb-5 border-b ${classes.hairline}`}
                >
                  {profile?.profile_image_url ? (
                    <img
                      src={profile.profile_image_url}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="h-11 w-11 rounded-full object-cover shrink-0"
                    />
                  ) : (
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#a34f1d] text-sm font-semibold text-[#f7f5f0]">
                      {initials}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <Input
                      value={nameDraft}
                      onChange={(e) => {
                        setNameDraft(e.target.value);
                        if (notice?.kind === 'warning') setNotice(null);
                      }}
                      onKeyDown={(e) => {
                        if (shouldSubmitOnEnter(e)) void handleSave();
                      }}
                      aria-label={t('nickname')}
                      placeholder={t('Enter Your Full Name')}
                      className="-ml-2 !h-8 w-[calc(100%+0.5rem)] !border-transparent !bg-transparent !px-2 !text-base font-semibold hover:!border-[var(--border)] focus-visible:!border-[var(--border)] focus-visible:!bg-[var(--surface-elevated)]"
                    />
                    {profile?.email && (
                      <div className={`truncate text-xs select-all ${classes.mutedText}`}>
                        {profile.email}
                      </div>
                    )}
                  </div>
                </section>

                <section aria-label={t('appearanceSection')} className="space-y-3">
                  <div className="flex min-h-10 items-center justify-between gap-3">
                    <span className={`text-sm ${classes.text}`}>{t('language')}</span>
                    <SegmentedRadio
                      ariaLabel={t('language')}
                      value={language?.startsWith('zh') ? 'zh' : 'en'}
                      onChange={changeLanguage}
                      className="!w-[152px]"
                      options={[
                        { value: 'zh', label: '中文' },
                        { value: 'en', label: 'English' },
                      ]}
                    />
                  </div>
                  <div className="flex min-h-10 items-center justify-between gap-3">
                    <span className={`text-sm ${classes.text}`}>{t('theme')}</span>
                    <SegmentedRadio
                      ariaLabel={t('theme')}
                      value={isDark ? 'dark' : 'light'}
                      onChange={(next) => setTheme(next === 'dark')}
                      className="!w-[152px]"
                      options={[
                        { value: 'light', label: t('lightTheme') },
                        { value: 'dark', label: t('darkTheme') },
                      ]}
                    />
                  </div>
                </section>

                {onOpenSettings && (
                  <div className={`sm:hidden border-t pt-2 ${classes.hairline}`}>
                    <button
                      type="button"
                      onClick={handleOpenSettings}
                      className={`${actionRowClass} -mx-2 w-[calc(100%+1rem)] justify-between ${classes.text}`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Cpu size={15} strokeWidth={1.6} className={`shrink-0 ${classes.mutedText}`} />
                        <span className="truncate">{t('settings')}</span>
                      </span>
                      <ChevronRight size={15} strokeWidth={1.6} className={classes.tertiaryText} />
                    </button>
                  </div>
                )}
              </div>
            )}

            {activePane === 'security' && (
              <section aria-label={t('securitySection')} className="flex flex-col gap-4">
                {isHosted ? (
                  <>
                    <h3 className={`m-0 flex items-center gap-2 text-sm font-semibold ${classes.text}`}>
                      <KeyRound size={15} strokeWidth={1.6} className={classes.mutedText} />
                      <span>{t('changePassword')}</span>
                    </h3>
                    <div className="space-y-2.5">
                      <PasswordInput
                        autoComplete="current-password"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        placeholder={t('currentPassword')}
                        aria-label={t('currentPassword')}
                      />
                      <PasswordInput
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder={t('newPassword')}
                        aria-label={t('newPassword')}
                      />
                      <PasswordInput
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        onKeyDown={(e) => {
                          if (shouldSubmitOnEnter(e)) void handleChangePassword();
                        }}
                        placeholder={t('confirmNewPassword')}
                        aria-label={t('confirmNewPassword')}
                      />
                      {passwordHintError && (
                        <p role="alert" className={`px-0.5 text-xs ${classes.dangerText}`}>
                          {passwordHintError}
                        </p>
                      )}
                      <div className="flex justify-end pt-1">
                        <Button
                          size="sm"
                          variant="primary"
                          loading={changingPassword}
                          disabled={!canSubmitPassword}
                          onClick={() => void handleChangePassword()}
                        >
                          {t('updatePassword')}
                        </Button>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="space-y-3">
                    <div className={`text-sm font-semibold flex items-center gap-2 ${classes.text}`}>
                      <KeyRound size={15} strokeWidth={1.6} className={classes.mutedText} />
                      <span>{t('wipeLocalKeys')}</span>
                    </div>
                    {pendingAction !== 'keys' ? (
                      <div className="flex items-center justify-between gap-3">
                        <span className={`text-xs leading-5 ${classes.mutedText}`}>
                          {t('privacyLocalTitle')}
                        </span>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => setPendingAction('keys')}
                        >
                          {t('confirmWipeKeys')}
                        </Button>
                      </div>
                    ) : (
                      <div
                        ref={confirmationRef}
                        className={`flex flex-wrap items-center justify-between gap-2 rounded-[10px] border p-2.5 text-xs ${classes.warnNotice}`}
                      >
                        <span>{t('wipeLocalKeysConfirm')}</span>
                        <div className="ml-auto flex items-center gap-2">
                          <Button size="sm" autoFocus onClick={() => setPendingAction(null)}>
                            {t('cancel')}
                          </Button>
                          <Button size="sm" variant="danger" onClick={handleWipeLocalKeys}>
                            {t('confirmWipeKeys')}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}

            {activePane === 'data' && (
              <section aria-label={t('dataManagement')} className="flex flex-col">
                <div className={`divide-y ${classes.divide}`}>
                  <div className="flex items-center justify-between gap-3 pb-3.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Download size={15} strokeWidth={1.6} className={`shrink-0 ${classes.mutedText}`} />
                      <span className={`truncate text-sm ${classes.text}`}>{t('exportAll')}</span>
                    </div>
                    <Button
                      size="sm"
                      disabled={noSessions}
                      title={noSessions ? t('noExportData') : t('exportAll')}
                      onClick={() => void handleExportAll()}
                      className="shrink-0"
                    >
                      {t('exportMdShort')}
                    </Button>
                  </div>

                  <div className="flex items-center justify-between gap-3 py-3.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileJson size={15} strokeWidth={1.6} className={`shrink-0 ${classes.mutedText}`} />
                      <span className={`truncate text-sm ${classes.text}`}>{t('exportBackupJson')}</span>
                    </div>
                    <Button
                      size="sm"
                      disabled={noSessions}
                      title={noSessions ? t('noExportData') : t('exportBackupJson')}
                      onClick={() => void handleExportJson()}
                      className="shrink-0"
                    >
                      {t('exportJsonShort')}
                    </Button>
                  </div>

                  <div className="flex items-center justify-between gap-3 py-3.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Upload size={15} strokeWidth={1.6} className={`shrink-0 ${classes.mutedText}`} />
                      <span className={`truncate text-sm ${classes.text}`}>{t('importBackupJson')}</span>
                    </div>
                    <input
                      ref={importInputRef}
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={(e) => void handleImportJson(e)}
                    />
                    <Button
                      size="sm"
                      loading={importing}
                      disabled={importing}
                      onClick={() => importInputRef.current?.click()}
                      className="shrink-0"
                    >
                      {t('importJsonShort')}
                    </Button>
                  </div>
                </div>

                <div className={`mt-2 border-t pt-3 ${classes.hairline}`}>
                  {pendingAction !== 'chats' ? (
                    <button
                      type="button"
                      disabled={noSessions}
                      onClick={() => setPendingAction('chats')}
                      className={`${actionRowClass} -mx-2 w-[calc(100%+1rem)] disabled:opacity-40 disabled:cursor-not-allowed ${classes.dangerText}`}
                    >
                      <Trash2 size={15} strokeWidth={1.6} className="shrink-0" />
                      <span>{t('clearAll')}</span>
                    </button>
                  ) : (
                    <div
                      ref={confirmationRef}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-[10px] border p-2.5 text-xs ${classes.errorNotice}`}
                    >
                      <span>{t('clearAllInlineConfirm')}</span>
                      <div className="ml-auto flex items-center gap-2">
                        <Button size="sm" autoFocus onClick={() => setPendingAction(null)}>
                          {t('cancel')}
                        </Button>
                        <Button size="sm" variant="danger" onClick={() => void handleClearAll()}>
                          {t('confirmClearChats')}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </section>
            )}

            <div
              title="AES-256-GCM"
              className={`sm:hidden mt-4 pt-3 border-t flex items-center gap-1.5 text-xs ${classes.hairline} ${classes.tertiaryText}`}
            >
              <ShieldCheck size={13} strokeWidth={1.6} className="shrink-0" />
              <span>{encryptionLabel}</span>
            </div>
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        open={discardOpen}
        title={t('unsavedNicknameTitle')}
        content={t('unsavedNicknameContent')}
        okText={t('discardClose')}
        cancelText={t('cancel')}
        danger
        onCancel={() => {
          pendingOpenSettingsRef.current = false;
          setDiscardOpen(false);
        }}
        onConfirm={() => {
          const openSettingsAfter = pendingOpenSettingsRef.current;
          pendingOpenSettingsRef.current = false;
          setDiscardOpen(false);
          onClose();
          if (openSettingsAfter) onOpenSettings?.();
        }}
      />
    </>
  );
};

export default ProfileModal;
