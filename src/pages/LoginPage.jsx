import { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { message, Spin } from 'antd';
import { ArrowLeft, Download, Eye, EyeOff, Info, Server, Sparkles } from 'lucide-react';
import NavHeader from '../components/NavHeader';
import AppLogo from '../components/AppLogo';
import { useLanguage, useAuth } from '../hooks';
import { useTheme } from '../contexts/ThemeContext';
import { userSignIn, userSignUp } from '../apis/auths';
import { userStore } from '../store';
import { consumeExpiredFlag } from '../utils/session';
import { reloadForCurrentUser } from '../store/llmConfig';
import { getLegacyLocalSessions } from '../store/db';
import { exportLegacyLocalSessionsAsJson } from '../utils/backup';
import { USE_LOCAL_DATA, GUEST_ACCOUNT } from '../constants';

const MIN_PASSWORD_LENGTH = 6;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// 字段级错误提示：校验失败留在对应输入框下方
const FieldError = ({ message: msg }) =>
  msg ? (
    <div className="mt-1.5 text-xs text-red-600 dark:text-red-400" role="alert">
      {msg}
    </div>
  ) : null;

const errorBorder = 'border-red-500 focus:border-red-500';

// 带眼睛切换的密码输入框
const PasswordInput = ({ value, onChange, placeholder, autoComplete, classes, error }) => {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input
        value={value}
        onChange={onChange}
        type={visible ? 'text' : 'password'}
        className={`h-10 px-3 pr-10 rounded-[10px] w-full text-[16px] sm:text-sm outline-none border transition-colors duration-150 ease-out ${classes.focusRing} ${
          error ? errorBorder : classes.input
        }`}
        placeholder={placeholder}
        autoComplete={autoComplete}
        aria-invalid={Boolean(error)}
      />
      <button
        type="button"
        tabIndex={-1}
        onClick={() => setVisible((v) => !v)}
        className={`absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-7 w-7 items-center justify-center rounded-md ${classes.buttonText} ${classes.buttonHover}`}
      >
        {visible ? <EyeOff size={15} strokeWidth={1.6} /> : <Eye size={15} strokeWidth={1.6} />}
      </button>
    </div>
  );
};

const LoginSignupForm = ({ WEBUI_NAME }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { classes } = useTheme();
  const { t } = useLanguage();
  const [view, setView] = useState('landing'); // 'landing' | 'server'
  const [mode, setMode] = useState('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [legacyCount, setLegacyCount] = useState(0);
  const [exportingLegacy, setExportingLegacy] = useState(false);
  const { isLoggedIn } = useAuth();

  const redirectTo = location.state?.from?.pathname || '/';

  const bind = (setter, field) => (e) => {
    setter(e.target.value);
    setErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
  };

  const switchMode = (next) => {
    setMode(next);
    setName('');
    setEmail('');
    setPassword('');
    setConfirmPassword('');
    setErrors({});
  };

  const validate = () => {
    const next = {};
    if (mode === 'signup' && !name.trim()) next.name = t('nameRequired');
    if (!email.trim()) next.email = t('emailRequired');
    else if (!EMAIL_PATTERN.test(email.trim())) next.email = t('emailInvalid');
    if (!password) next.password = t('passwordRequired');
    else if (mode === 'signup' && password.length < MIN_PASSWORD_LENGTH) {
      next.password = t('passwordTooShort');
    }
    if (mode === 'signup' && confirmPassword !== password) {
      next.confirmPassword = t('passwordMismatch');
    }
    return next;
  };

  const handleGuestEnter = () => {
    localStorage.setItem('demo_mode', 'true');
    userStore.setUser({
      email: GUEST_ACCOUNT.email,
      name: localStorage.getItem('demo_name') || GUEST_ACCOUNT.name,
      profile_image_url: '',
    });
    reloadForCurrentUser();
    navigate('/new', { replace: true });
  };

  const handleExportLegacy = async () => {
    if (exportingLegacy) return;
    setExportingLegacy(true);
    try {
      const count = await exportLegacyLocalSessionsAsJson();
      if (!count) message.info(t('legacyExportEmpty'));
    } catch (err) {
      message.error(t('exportFailed', { msg: err.message }));
    } finally {
      setExportingLegacy(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;

    const nextErrors = validate();
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
    setErrors({});

    setLoading(true);
    try {
      let session;
      if (mode === 'signin') {
        session = await userSignIn({ email: email.trim(), password });
        message.success(t('signInSuccess'));
      } else {
        session = await userSignUp({
          name: name.trim(),
          email: email.trim(),
          password,
          profile_image_url: '',
        });
        message.success(t('signUpSuccess'));
      }
      userStore.setUser(session);
      reloadForCurrentUser();
      navigate(redirectTo, { replace: true });
    } catch (err) {
      message.error(err.message || t('somethingWentWrong'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isLoggedIn) return;
    message.info(t('alreadyLoggedIn'));
    const timer = window.setTimeout(() => navigate('/', { replace: true }), 1200);
    return () => window.clearTimeout(timer);
  }, [isLoggedIn, navigate, t]);

  useEffect(() => {
    if (consumeExpiredFlag()) {
      message.warning(t('sessionExpired'));
      setView('server');
    }
  }, [t]);

  useEffect(() => {
    getLegacyLocalSessions()
      .then(({ count }) => setLegacyCount(count))
      .catch(() => {});
  }, []);

  return (
    <div className={`${classes.bg} ${classes.text} ${classes.themeTransition} min-h-screen w-full flex flex-col`}>
      {/* 与主对话页同源的通透顶栏 */}
      <div className={`h-[calc(3.5rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] px-4 md:px-6 flex items-center justify-between flex-shrink-0 ${classes.bg} ${classes.themeTransition}`}>
        <AppLogo name={WEBUI_NAME} />
        <NavHeader />
      </div>

      {/* 无外框居中区域 */}
      <div className="flex-1 flex items-start justify-center px-5 pt-12 sm:pt-16 pb-10">
        <div className="w-full max-w-[380px]">
          {view === 'landing' ? (
            <div className="space-y-7">
              <div className="space-y-2">
                <h1 className="font-editorial-serif text-2xl sm:text-[30px]">{WEBUI_NAME}</h1>
                <p className={`text-sm leading-6 ${classes.mutedText}`}>{t('landingSubtitle')}</p>
              </div>

              <div className="space-y-3">
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={handleGuestEnter}
                    className={`min-h-11 w-full rounded-[10px] px-4 font-medium text-sm flex items-center justify-center gap-2 transition-all duration-150 ease-out ${classes.focusRing} active:scale-[0.99] ${classes.accentBtn}`}
                  >
                    <Sparkles size={15} strokeWidth={1.6} />
                    <span>{t('tryDemo')}</span>
                  </button>
                  <p className={`text-xs leading-5 px-0.5 ${classes.tertiaryText}`}>{t('tryDemoHint')}</p>
                </div>

                {!USE_LOCAL_DATA ? (
                  <div className="space-y-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setView('server')}
                      className={`min-h-11 w-full rounded-[10px] border px-4 font-medium text-sm flex items-center justify-center gap-2 transition-colors duration-150 ease-out ${classes.focusRing} active:scale-[0.99] ${classes.border} ${classes.text} ${classes.buttonHover}`}
                    >
                      <Server size={15} strokeWidth={1.6} />
                      <span>{t('signInSelfHosted')}</span>
                    </button>
                    <p className={`text-xs leading-5 px-0.5 ${classes.tertiaryText}`}>{t('signInSelfHostedHint')}</p>
                  </div>
                ) : (
                  <p className={`pt-1 text-xs leading-5 ${classes.tertiaryText}`}>{t('staticServerUnavailable')}</p>
                )}
              </div>

              {legacyCount > 0 && (
                <div className={`rounded-xl border p-3.5 space-y-2.5 ${classes.hairline} ${classes.panel}`}>
                  <div className="text-xs font-medium">{t('legacyDataFound', { count: legacyCount })}</div>
                  <p className={`text-xs leading-5 ${classes.mutedText}`}>{t('legacyDataLandingHint')}</p>
                  <button
                    type="button"
                    onClick={handleExportLegacy}
                    disabled={exportingLegacy}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 ${classes.border} ${classes.text} ${classes.buttonHover} disabled:opacity-50`}
                  >
                    <Download size={13} strokeWidth={1.6} />
                    <span>{t('exportLegacyJson')}</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <Spin spinning={loading} delay={300}>
              <form className="flex flex-col" onSubmit={handleSubmit} noValidate>
                <button
                  type="button"
                  onClick={() => setView('landing')}
                  className={`self-start mb-4 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 -ml-2 text-xs font-medium transition-colors ${classes.mutedText} ${classes.buttonHover}`}
                >
                  <ArrowLeft size={14} strokeWidth={1.6} />
                  <span>{t('backToEntry')}</span>
                </button>

                <div className="space-y-2">
                  <h1 className="font-editorial-serif text-2xl sm:text-[28px]">
                    {mode === 'signin'
                      ? t('signInTitle', { name: WEBUI_NAME })
                      : t('signUpTitle', { name: WEBUI_NAME })}
                  </h1>
                  {mode === 'signup' && (
                    <div className={`flex items-start gap-2 text-xs leading-5 ${classes.mutedText}`}>
                      <Info size={15} strokeWidth={1.6} className="mt-0.5 shrink-0" />
                      <span>{t('serverSyncNotice')}</span>
                    </div>
                  )}
                </div>

                <div className="flex flex-col mt-6 gap-4 mb-6">
                  {mode === 'signup' && (
                    <div>
                      <div className={`text-xs font-medium text-left mb-1.5 ${classes.mutedText}`}>{t('Name')}</div>
                      <input
                        value={name}
                        onChange={bind(setName, 'name')}
                        type="text"
                        className={`h-10 px-3 rounded-[10px] w-full text-[16px] sm:text-sm outline-none border transition-colors duration-150 ease-out ${classes.focusRing} ${
                          errors.name ? errorBorder : classes.input
                        }`}
                        autoComplete="name"
                        placeholder={t('Enter Your Full Name')}
                        aria-invalid={Boolean(errors.name)}
                      />
                      <FieldError message={errors.name} />
                    </div>
                  )}

                  <div>
                    <div className={`text-xs font-medium text-left mb-1.5 ${classes.mutedText}`}>{t('Email')}</div>
                    <input
                      value={email}
                      onChange={bind(setEmail, 'email')}
                      type="email"
                      className={`h-10 px-3 rounded-[10px] w-full text-[16px] sm:text-sm outline-none border transition-colors duration-150 ease-out ${classes.focusRing} ${
                        errors.email ? errorBorder : classes.input
                      }`}
                      autoComplete="email"
                      placeholder={t('Enter Your Email')}
                      aria-invalid={Boolean(errors.email)}
                    />
                    <FieldError message={errors.email} />
                  </div>

                  <div>
                    <div className={`text-xs font-medium text-left mb-1.5 ${classes.mutedText}`}>{t('Password')}</div>
                    <PasswordInput
                      value={password}
                      onChange={bind(setPassword, 'password')}
                      placeholder={t('Enter Your Password')}
                      autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                      classes={classes}
                      error={errors.password}
                    />
                    <FieldError message={errors.password} />
                    {mode === 'signup' && !errors.password && (
                      <div className={`mt-1.5 text-xs ${classes.mutedText}`}>{t('passwordHint')}</div>
                    )}
                  </div>

                  {mode === 'signup' && (
                    <div>
                      <div className={`text-xs font-medium text-left mb-1.5 ${classes.mutedText}`}>{t('Confirm Password')}</div>
                      <PasswordInput
                        value={confirmPassword}
                        onChange={bind(setConfirmPassword, 'confirmPassword')}
                        placeholder={t('Enter Your Password Again')}
                        autoComplete="new-password"
                        classes={classes}
                        error={errors.confirmPassword}
                      />
                      <FieldError message={errors.confirmPassword} />
                    </div>
                  )}
                </div>

                <div className="space-y-2.5">
                  <button
                    className={`min-h-10 w-full rounded-[10px] font-medium text-sm transition-all duration-150 ease-out ${classes.focusRing} active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed disabled:active:scale-100 ${classes.accentBtn}`}
                    type="submit"
                    disabled={loading}
                  >
                    {loading
                      ? t('submitting')
                      : mode === 'signin'
                        ? t('Sign in')
                        : t('Create Account')}
                  </button>

                  <div className={`pt-2 text-xs ${classes.mutedText}`}>
                    {mode === 'signin' ? t('Dont have an account?') : t('Already have an account?')}
                    <button
                      className={`font-medium underline underline-offset-4 ml-1 ${classes.text}`}
                      type="button"
                      onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')}
                    >
                      {mode === 'signin' ? t('Sign up') : t('Sign in')}
                    </button>
                  </div>
                </div>
              </form>
            </Spin>
          )}
        </div>
      </div>
    </div>
  );
};

export default LoginSignupForm;
