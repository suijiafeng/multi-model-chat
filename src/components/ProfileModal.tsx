import { useEffect, useLayoutEffect, useState, useRef, type ChangeEvent, type ReactNode } from 'react';
import {
  Download,
  Upload,
  FileJson,
  Settings,
  Trash2,
  ChevronRight,
  ShieldCheck,
  KeyRound,
  Languages,
  Moon,
  Sun,
  ChevronDown,
  type LucideIcon,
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
import { Button, Dialog } from './ui';

interface DisplayPreferenceProps {
  icon: LucideIcon;
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}

const DisplayPreference = ({ icon: Icon, label, value, onChange, children }: DisplayPreferenceProps) => {
  const { classes } = useTheme();
  return (
    <label className={`flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm ${classes.text} ${classes.buttonHover}`}>
      <Icon size={16} strokeWidth={1.6} className={classes.mutedText} />
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={`h-10 min-w-0 flex-1 cursor-pointer appearance-none rounded-lg bg-transparent pr-6 text-right [text-align-last:right] ${classes.mutedText} ${classes.focusRing}`}
      >
        {children}
      </select>
      <ChevronDown size={15} strokeWidth={1.6} className={`pointer-events-none -ml-6 ${classes.tertiaryText}`} />
    </label>
  );
};

interface ModalNotice {
  kind: 'error' | 'warning' | 'info' | 'success';
  text: string;
}

export interface ProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  onChatsCleared?: () => void;
  onChatsUpdated?: () => void;
  onOpenModelSettings?: () => void;
}

const ProfileModal = ({
  isOpen,
  onClose,
  onChatsCleared,
  onChatsUpdated,
  onOpenModelSettings,
}: ProfileModalProps) => {
  const { classes, isDark, setTheme } = useTheme();
  const { t, language, changeLanguage } = useLanguage();
  const profile = useUserProfile();
  const [nameDraft, setNameDraft] = useState(profile?.name || '');
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pendingAction, setPendingAction] = useState<'keys' | 'chats' | null>(null);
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
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      setNotice({ kind: 'warning', text: t('nicknameRequired') });
      return;
    }
    setSaving(true);
    try {
      await runAction(async () => {
        await updateProfileName(trimmed);
        if (userStore.userProfile) {
          userStore.setUser({ ...userStore.userProfile, name: trimmed });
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
    if (!currentPassword || !newPassword) {
      setNotice({ kind: 'warning', text: t('passwordFieldsRequired') });
      return;
    }
    if (newPassword !== confirmPassword) {
      setNotice({ kind: 'warning', text: t('passwordMismatch') });
      return;
    }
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

  const actionRowClass = `flex w-full min-h-11 items-center gap-2 px-2 py-2 text-left text-sm rounded-lg transition-colors duration-150 ease-out ${classes.buttonHover} ${classes.focusRing}`;
  const dataActionRowClass = `${actionRowClass} ${classes.text}`;
  const initials = (profile?.name || profile?.email || 'U').slice(0, 2).toUpperCase();

  const noticeClass =
    notice?.kind === 'error'
      ? classes.errorNotice
      : notice?.kind === 'warning'
        ? classes.warnNotice
        : `${classes.border} ${classes.subtle} ${classes.text}`;

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      title={t('profile')}
      widthClass="max-w-[460px]"
      footer={
        <div className="flex items-center justify-end gap-2">
          {nameDraft !== (profile?.name || '') ? (
            <>
              <Button onClick={onClose}>{t('cancel')}</Button>
              <Button variant="primary" loading={saving} onClick={() => void handleSave()}>
                {t('save')}
              </Button>
            </>
          ) : (
            <Button onClick={onClose}>{t('close')}</Button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-3 py-4 sm:gap-4">
        {notice && (
          <div
            role={notice.kind === 'error' || notice.kind === 'warning' ? 'alert' : 'status'}
            className={`rounded-[10px] border px-3 py-2 text-xs leading-5 ${noticeClass}`}
          >
            {notice.text}
          </div>
        )}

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
              onChange={(e) => {
                setNameDraft(e.target.value);
                if (notice?.kind === 'warning') setNotice(null);
              }}
              onKeyDown={(e) => {
                if (shouldSubmitOnEnter(e)) void handleSave();
              }}
              aria-label={t('nickname')}
              placeholder={t('Enter Your Full Name')}
              className={`h-10 sm:h-9 w-full rounded-[10px] border px-2.5 text-base sm:text-sm font-medium outline-none ${classes.focusRing} ${classes.input} ${classes.themeTransition}`}
            />
            {profile?.email && (
              <div className={`truncate px-0.5 text-xs select-all ${classes.mutedText}`}>
                {profile.email}
              </div>
            )}
          </div>
        </div>

        <div role="group" aria-label={t('displayOptions')}>
          <DisplayPreference
            icon={Languages}
            label={t('language')}
            value={language?.startsWith('zh') ? 'zh' : 'en'}
            onChange={changeLanguage}
          >
            <option value="zh">中文</option>
            <option value="en">English</option>
          </DisplayPreference>
          <DisplayPreference
            icon={isDark ? Moon : Sun}
            label={t('theme')}
            value={isDark ? 'dark' : 'light'}
            onChange={(next) => setTheme(next === 'dark')}
          >
            <option value="light">{t('lightTheme')}</option>
            <option value="dark">{t('darkTheme')}</option>
          </DisplayPreference>
        </div>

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

        <div role="group" aria-label={t('dataManagement')} className={`border-t pt-2 ${classes.hairline}`}>
          <button
            type="button"
            onClick={onOpenModelSettings}
            className={`${dataActionRowClass} justify-between`}
          >
            <span className="flex items-center gap-2">
              <Settings size={16} strokeWidth={1.6} className={classes.mutedText} />
              <span>{t('settings')}</span>
            </span>
            <ChevronRight size={15} strokeWidth={1.6} className={classes.tertiaryText} />
          </button>

          <button type="button" onClick={() => void handleExportAll()} className={dataActionRowClass}>
            <Download size={16} strokeWidth={1.6} className={classes.mutedText} />
            <span>{t('exportAll')}</span>
          </button>

          <button type="button" onClick={() => void handleExportJson()} className={dataActionRowClass}>
            <FileJson size={16} strokeWidth={1.6} className={classes.mutedText} />
            <span>{t('exportBackupJson')}</span>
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
            className={`${dataActionRowClass} disabled:opacity-50`}
          >
            <Upload size={16} strokeWidth={1.6} className={classes.mutedText} />
            <span>{t('importBackupJson')}</span>
          </button>

          {isHosted && (
            <div className={`mt-1 border-t pt-1 ${classes.hairline}`}>
              <button
                type="button"
                onClick={() => setPasswordOpen((v) => !v)}
                className={`${dataActionRowClass} justify-between`}
                aria-expanded={passwordOpen}
              >
                <span className="flex items-center gap-2">
                  <KeyRound size={16} strokeWidth={1.6} className={classes.mutedText} />
                  <span>{t('changePassword')}</span>
                </span>
                <ChevronDown
                  size={15}
                  strokeWidth={1.6}
                  className={`transition-transform duration-150 ${classes.tertiaryText} ${passwordOpen ? 'rotate-180' : ''}`}
                />
              </button>
              {passwordOpen && (
                <div className="space-y-2 px-2 pb-2 pt-1">
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder={t('currentPassword')}
                    aria-label={t('currentPassword')}
                    className={`h-9 w-full rounded-[8px] border px-2.5 text-sm outline-none ${classes.focusRing} ${classes.input}`}
                  />
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={t('newPassword')}
                    aria-label={t('newPassword')}
                    className={`h-9 w-full rounded-[8px] border px-2.5 text-sm outline-none ${classes.focusRing} ${classes.input}`}
                  />
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    onKeyDown={(e) => {
                      if (shouldSubmitOnEnter(e)) void handleChangePassword();
                    }}
                    placeholder={t('confirmNewPassword')}
                    aria-label={t('confirmNewPassword')}
                    className={`h-9 w-full rounded-[8px] border px-2.5 text-sm outline-none ${classes.focusRing} ${classes.input}`}
                  />
                  <div className="flex justify-end gap-2 pt-0.5">
                    <Button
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
                      variant="primary"
                      loading={changingPassword}
                      onClick={() => void handleChangePassword()}
                    >
                      {t('updatePassword')}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className={`border-t pt-2 ${classes.hairline}`}>
          {!isHosted && (
            <div>
              {pendingAction !== 'keys' ? (
                <button
                  type="button"
                  onClick={() => setPendingAction('keys')}
                  className={`${actionRowClass} ${isDark ? 'text-[#e2b969]' : 'text-[#8a5b14]'}`}
                >
                  <KeyRound size={16} strokeWidth={1.6} className="shrink-0" />
                  <span>{t('wipeLocalKeys')}</span>
                </button>
              ) : (
                <div ref={confirmationRef} className="flex flex-wrap items-center justify-between gap-2 p-2 text-xs">
                  <span className={isDark ? 'text-[#e2b969]' : 'text-[#8a5b14]'}>
                    {t('wipeLocalKeysConfirm')}
                  </span>
                  <div className="ml-auto flex max-w-full items-center gap-2 max-sm:[&>button]:min-h-10">
                    <button
                      type="button"
                      autoFocus
                      onClick={() => setPendingAction(null)}
                      className={`rounded-[8px] border px-2.5 py-1 ${classes.border} ${classes.text} ${classes.buttonHover}`}
                    >
                      {t('cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={handleWipeLocalKeys}
                      className="rounded-[8px] bg-[#8a5b14] px-2.5 py-1 font-medium text-[#f7f5f0] hover:opacity-90"
                    >
                      {t('confirmWipeKeys')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div>
            {pendingAction !== 'chats' ? (
              <button
                type="button"
                onClick={() => setPendingAction('chats')}
                className={`${actionRowClass} ${classes.dangerText}`}
              >
                <Trash2 size={16} strokeWidth={1.6} />
                <span>{t('clearAll')}</span>
              </button>
            ) : (
              <div ref={confirmationRef} className="flex flex-wrap items-center justify-between gap-2 p-2 text-xs">
                <span className={classes.dangerText}>
                  {t('clearAllInlineConfirm')}
                </span>
                <div className="ml-auto flex max-w-full items-center gap-2 max-sm:[&>button]:min-h-10">
                  <button
                    type="button"
                    autoFocus
                    onClick={() => setPendingAction(null)}
                    className={`rounded-[8px] border px-2.5 py-1 ${classes.border} ${classes.text} ${classes.buttonHover}`}
                  >
                    {t('cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleClearAll()}
                    className="rounded-[8px] bg-[#9e3528] px-2.5 py-1 font-medium text-[#f7f5f0] hover:opacity-90"
                  >
                    {t('confirmClearChats')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
};

export default ProfileModal;
