import { useEffect, useLayoutEffect, useState, useRef, type ChangeEvent } from 'react';
import {
  Download,
  Upload,
  FileJson,
  Trash2,
  ShieldCheck,
  KeyRound,
  Languages,
  Moon,
  Sun,
  ChevronDown,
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

interface ModalNotice {
  kind: 'error' | 'warning' | 'info' | 'success';
  text: string;
}

export interface ProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessionCount?: number;
  onChatsCleared?: () => void;
  onChatsUpdated?: () => void;
}

const MIN_PASSWORD_LENGTH = 6;

const ProfileModal = ({
  isOpen,
  onClose,
  sessionCount,
  onChatsCleared,
  onChatsUpdated,
}: ProfileModalProps) => {
  const { classes, isDark, setTheme } = useTheme();
  const { t, language, changeLanguage } = useLanguage();
  const profile = useUserProfile();
  const [nameDraft, setNameDraft] = useState(profile?.name || '');
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pendingAction, setPendingAction] = useState<'keys' | 'chats' | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [notice, setNotice] = useState<ModalNotice | null>(null);
  const confirmationRef = useRef<HTMLDivElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const isHosted = isServerAccountSession();

  useEffect(() => {
    if (isOpen) {
      setNameDraft(userStore.userProfile?.name || '');
      setPendingAction(null);
      setDiscardOpen(false);
      setPasswordOpen(false);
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

  const handleRequestClose = () => {
    if (nicknameDirty) {
      setDiscardOpen(true);
      return;
    }
    onClose();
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
        setPasswordOpen(false);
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

  const actionRowClass = `flex w-full min-h-11 sm:min-h-10 items-center gap-2 px-2 py-2 text-left text-sm rounded-[8px] transition-colors duration-150 ease-out ${classes.buttonHover} ${classes.focusRing}`;
  const subtleActionBtn = `inline-flex min-h-9 max-sm:min-h-10 w-full items-center justify-center gap-1.5 rounded-[8px] px-2.5 text-xs font-medium transition-colors duration-150 ease-out disabled:opacity-50 ${classes.subtle} ${classes.text} ${classes.buttonHover} ${classes.focusRing}`;
  const initials = (profile?.name || profile?.email || 'U').slice(0, 2).toUpperCase();

  const noticeClass =
    notice?.kind === 'error'
      ? classes.errorNotice
      : notice?.kind === 'warning'
        ? classes.warnNotice
        : `${classes.border} ${classes.subtle} ${classes.text}`;

  return (
    <>
      <Dialog
        open={isOpen}
        onClose={handleRequestClose}
        lightDismiss={!nicknameDirty}
        closeOnEsc={!nicknameDirty}
        onCancelBlocked={handleRequestClose}
        title={t('profile')}
        widthClass="max-w-[460px]"
        footer={
          <div className="flex items-center justify-end gap-2">
            {nicknameDirty ? (
              <>
                <Button onClick={handleRequestClose}>{t('cancel')}</Button>
                <Button variant="primary" loading={saving} disabled={!canSaveNickname} onClick={() => void handleSave()}>
                  {t('save')}
                </Button>
              </>
            ) : (
              <Button onClick={onClose}>{t('close')}</Button>
            )}
          </div>
        }
      >
        <div className="flex flex-col gap-4 py-4">
          {notice && (
            <div
              role={notice.kind === 'error' || notice.kind === 'warning' ? 'alert' : 'status'}
              className={`rounded-[10px] border px-3 py-2 text-xs leading-5 ${noticeClass}`}
            >
              {notice.text}
            </div>
          )}

          {/* Section 1: Account */}
          <section aria-label={t('accountSection')} className="flex items-center gap-3.5">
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
                className="font-medium"
              />
              {profile?.email && (
                <div className={`truncate px-0.5 text-xs select-all ${classes.mutedText}`}>
                  {profile.email}
                </div>
              )}
            </div>
          </section>

          {/* Section 2: Appearance & Language */}
          <section
            aria-label={t('appearanceSection')}
            className={`space-y-2 border-t pt-3.5 ${classes.hairline}`}
          >
            <div className="flex items-center justify-between gap-3">
              <span className={`inline-flex items-center gap-2 text-sm ${classes.text}`}>
                <Languages size={15} strokeWidth={1.6} className={classes.mutedText} />
                {t('language')}
              </span>
              <SegmentedRadio
                ariaLabel={t('language')}
                value={language?.startsWith('zh') ? 'zh' : 'en'}
                onChange={changeLanguage}
                className="!w-[164px]"
                options={[
                  { value: 'zh', label: '中文' },
                  { value: 'en', label: 'English' },
                ]}
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className={`inline-flex items-center gap-2 text-sm ${classes.text}`}>
                {isDark ? (
                  <Moon size={15} strokeWidth={1.6} className={classes.mutedText} />
                ) : (
                  <Sun size={15} strokeWidth={1.6} className={classes.mutedText} />
                )}
                {t('theme')}
              </span>
              <SegmentedRadio
                ariaLabel={t('theme')}
                value={isDark ? 'dark' : 'light'}
                onChange={(next) => setTheme(next === 'dark')}
                className="!w-[164px]"
                options={[
                  { value: 'light', label: t('lightTheme') },
                  { value: 'dark', label: t('darkTheme') },
                ]}
              />
            </div>
          </section>

          {/* Section 3: Security & Storage */}
          <section
            aria-label={t('securitySection')}
            className={`space-y-2 border-t pt-3.5 ${classes.hairline}`}
          >
            <div
              className={`flex items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-xs ${classes.panel}`}
            >
              <span className={`inline-flex items-center gap-2 font-medium ${classes.text}`}>
                <ShieldCheck size={14} strokeWidth={1.6} className={`shrink-0 ${classes.mutedText}`} />
                {isHosted ? t('privacyHostedTitle') : t('privacyLocalTitle')}
              </span>
              <span className={`font-mono ${classes.tertiaryText}`}>AES-256-GCM</span>
            </div>

            {isHosted && (
              <div>
                <button
                  type="button"
                  onClick={() => setPasswordOpen((v) => !v)}
                  className={`${actionRowClass} justify-between ${classes.text}`}
                  aria-expanded={passwordOpen}
                >
                  <span className="flex items-center gap-2">
                    <KeyRound size={15} strokeWidth={1.6} className={classes.mutedText} />
                    <span>{t('changePassword')}</span>
                  </span>
                  <ChevronDown
                    size={15}
                    strokeWidth={1.6}
                    className={`transition-transform duration-150 ${classes.tertiaryText} ${passwordOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                {passwordOpen && (
                  <div className="space-y-2 px-1 pb-1 pt-2">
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
                    <div className="flex justify-end gap-2 pt-0.5">
                      <Button
                        size="sm"
                        onClick={() => {
                          setPasswordOpen(false);
                          setCurrentPassword('');
                          setNewPassword('');
                          setConfirmPassword('');
                        }}
                      >
                        {t('cancel')}
                      </Button>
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
                )}
              </div>
            )}
          </section>

          {/* Section 4: Data & Backup */}
          <section
            aria-label={t('dataManagement')}
            className={`space-y-2 border-t pt-3.5 ${classes.hairline}`}
          >
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={noSessions}
                onClick={() => void handleExportAll()}
                title={noSessions ? t('noExportData') : t('exportAll')}
                className={`${subtleActionBtn} disabled:cursor-not-allowed`}
              >
                <Download size={14} strokeWidth={1.6} className={`shrink-0 ${classes.mutedText}`} />
                <span className="truncate">{t('exportMdShort')}</span>
              </button>
              <button
                type="button"
                disabled={noSessions}
                onClick={() => void handleExportJson()}
                title={noSessions ? t('noExportData') : t('exportBackupJson')}
                className={`${subtleActionBtn} disabled:cursor-not-allowed`}
              >
                <FileJson size={14} strokeWidth={1.6} className={`shrink-0 ${classes.mutedText}`} />
                <span className="truncate">{t('exportJsonShort')}</span>
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => void handleImportJson(e)}
              />
              <button
                type="button"
                disabled={importing}
                onClick={() => importInputRef.current?.click()}
                title={t('importBackupJson')}
                className={subtleActionBtn}
              >
                <Upload size={14} strokeWidth={1.6} className={`shrink-0 ${classes.mutedText}`} />
                <span className="truncate">{t('importJsonShort')}</span>
              </button>
            </div>

            <div className="space-y-1.5 pt-1">
              {!isHosted && (
                <div>
                  {pendingAction !== 'keys' ? (
                    <button
                      type="button"
                      onClick={() => setPendingAction('keys')}
                      className={`${actionRowClass} ${isDark ? 'text-[#e2b969]' : 'text-[#8a5b14]'}`}
                    >
                      <KeyRound size={15} strokeWidth={1.6} className="shrink-0" />
                      <span>{t('wipeLocalKeys')}</span>
                    </button>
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

              <div>
                {pendingAction !== 'chats' ? (
                  <button
                    type="button"
                    disabled={noSessions}
                    onClick={() => setPendingAction('chats')}
                    className={`${actionRowClass} disabled:opacity-40 disabled:cursor-not-allowed ${classes.dangerText}`}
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
            </div>
          </section>
        </div>
      </Dialog>

      <ConfirmDialog
        open={discardOpen}
        title={t('unsavedNicknameTitle')}
        content={t('unsavedNicknameContent')}
        okText={t('discardClose')}
        cancelText={t('cancel')}
        danger
        onCancel={() => setDiscardOpen(false)}
        onConfirm={() => {
          setDiscardOpen(false);
          onClose();
        }}
      />
    </>
  );
};

export default ProfileModal;
