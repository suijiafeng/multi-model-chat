import { useState, useEffect, type ChangeEvent, type FormEvent } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Info,
  Lock,
  Layers,
  Minimize2,
  Server,
} from 'lucide-react';
import NavHeader from '../components/NavHeader';
import AppLogo from '../components/AppLogo';
import { Spinner } from '../components/ui';
import { useLanguage, useAuth } from '../hooks';
import { useTheme, type ThemeClasses } from '../contexts/ThemeContext';
import { userSignIn, userSignUp } from '../apis/auths';
import { userStore } from '../store';
import { consumeExpiredFlag } from '../utils/session';
import { reloadForCurrentUser } from '../store/llmConfig';
import { toast } from '../utils/toast';
import { USE_LOCAL_DATA, GUEST_ACCOUNT } from '../constants';
import { getErrorMessage, isRecord } from '../types';

const MIN_PASSWORD_LENGTH = 6;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const FieldError = ({ message: msg }: { message?: string }) =>
  msg ? (
    <div className="mt-1.5 text-xs text-[#9e3528] dark:text-[#e58f82]" role="alert">
      {msg}
    </div>
  ) : null;

const errorBorder = 'border-[#9e3528] focus:border-[#9e3528] dark:border-[#e58f82]';

interface LoginPasswordInputProps {
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  placeholder: string;
  autoComplete: string;
  classes: ThemeClasses;
  error?: string;
  t: (key: string) => string;
}

const LoginPasswordInput = ({
  value,
  onChange,
  placeholder,
  autoComplete,
  classes,
  error,
  t,
}: LoginPasswordInputProps) => {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input
        value={value}
        onChange={onChange}
        type={visible ? 'text' : 'password'}
        className={`h-11 sm:h-10 px-3 pr-11 rounded-[8px] w-full text-[16px] sm:text-sm outline-none border transition-colors duration-150 ease-out ${classes.focusRing} ${
          error ? errorBorder : classes.input
        }`}
        placeholder={placeholder}
        autoComplete={autoComplete}
        aria-invalid={Boolean(error)}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={visible ? t('hidePassword') : t('showPassword')}
        onClick={() => setVisible((v) => !v)}
        className={`absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-[6px] ${classes.buttonText} ${classes.buttonHover}`}
      >
        {visible ? <EyeOff size={15} strokeWidth={1.6} /> : <Eye size={15} strokeWidth={1.6} />}
      </button>
    </div>
  );
};

interface FormErrors {
  name?: string;
  email?: string;
  password?: string;
  confirmPassword?: string;
}

const LoginSignupForm = ({ WEBUI_NAME }: { WEBUI_NAME: string }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
  const [view, setView] = useState<'landing' | 'server'>('landing');
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});
  const [loading, setLoading] = useState(false);
  const { isLoggedIn } = useAuth();

  const rawState: unknown = location.state;
  const redirectTo =
    isRecord(rawState) &&
    isRecord(rawState.from) &&
    typeof rawState.from.pathname === 'string'
      ? rawState.from.pathname
      : '/';

  const bind =
    (setter: (val: string) => void, field: keyof FormErrors) =>
    (e: ChangeEvent<HTMLInputElement>) => {
      setter(e.target.value);
      setErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
    };

  const switchMode = (next: 'signin' | 'signup') => {
    setMode(next);
    setName('');
    setEmail('');
    setPassword('');
    setConfirmPassword('');
    setErrors({});
  };

  const validate = (): FormErrors => {
    const next: FormErrors = {};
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
    let guestName: string = GUEST_ACCOUNT.name;
    try {
      localStorage.setItem('demo_mode', 'true');
      guestName = localStorage.getItem('demo_name') || GUEST_ACCOUNT.name;
    } catch {
      // Continue entering guest mode even when storage is unavailable.
    }
    userStore.setUser({
      email: GUEST_ACCOUNT.email,
      name: guestName,
      profile_image_url: '',
    });
    reloadForCurrentUser();
    navigate('/new', { replace: true });
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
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
        toast.success(t('signInSuccess'));
      } else {
        session = await userSignUp({
          name: name.trim(),
          email: email.trim(),
          password,
          profile_image_url: '',
        });
        toast.success(t('signUpSuccess'));
      }
      userStore.setUser(session);
      reloadForCurrentUser();
      navigate(redirectTo, { replace: true });
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, t('somethingWentWrong')));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isLoggedIn) return;
    toast.info(t('alreadyLoggedIn'));
    const timer = window.setTimeout(() => navigate('/', { replace: true }), 1200);
    return () => window.clearTimeout(timer);
  }, [isLoggedIn, navigate, t]);

  useEffect(() => {
    if (consumeExpiredFlag()) {
      toast.warning(t('sessionExpired'));
      setView('server');
    }
  }, [t]);

  const capabilities = [
    { icon: Layers, text: t('landingCapMultiVendor') },
    { icon: Minimize2, text: t('landingCapCompress') },
    { icon: Lock, text: t('landingCapPrivacy') },
  ];

  return (
    <div
      className={`${classes.bg} ${classes.text} ${classes.themeTransition} min-h-[100dvh] w-full flex flex-col pb-[max(1.5rem,env(safe-area-inset-bottom))]`}
    >
      <header
        className={`h-[calc(3.5rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] px-4 md:px-8 flex items-center justify-between flex-shrink-0 border-b ${classes.hairline}`}
      >
        <AppLogo name={WEBUI_NAME} />
        <NavHeader />
      </header>

      <main
        className={`flex-1 flex justify-center lg:items-center lg:px-10 lg:py-14 ${
          view === 'landing' ? 'items-center px-5 py-10' : 'items-start px-4 py-4 sm:py-8'
        }`}
      >
        <div className="w-full max-w-[920px] grid grid-cols-1 lg:grid-cols-[1.15fr_0.85fr] gap-10 lg:gap-16 items-center justify-items-center lg:justify-items-stretch">
          <section className={`space-y-6 ${view === 'landing' ? '' : 'hidden lg:block'}`}>
            <h1 className="font-editorial-serif text-[32px] leading-[1.2] sm:text-[40px] lg:text-[44px] tracking-[-0.02em] text-balance">
              {t('landingHeadline')}
            </h1>

            <ul className={`pt-4 border-t space-y-3 ${classes.hairline}`}>
              {capabilities.map(({ icon: Icon, text }) => (
                <li key={text} className="flex items-start gap-3 text-sm leading-6">
                  <Icon
                    size={16}
                    strokeWidth={1.6}
                    className={`mt-1 shrink-0 ${classes.accentText}`}
                    aria-hidden="true"
                  />
                  <span className={classes.bodyText}>{text}</span>
                </li>
              ))}
            </ul>
          </section>

          <section
            className={`w-full max-w-[400px] lg:max-w-none rounded-[16px] border ${view === 'landing' ? 'p-6' : 'p-4'} sm:p-7 ${classes.elevated} ${classes.border} ${
              isDark
                ? 'shadow-[0_14px_34px_-12px_rgba(0,0,0,0.48)]'
                : 'shadow-[0_12px_28px_-14px_rgba(31,29,26,0.12)]'
            }`}
          >
            {view === 'landing' ? (
              <div className="space-y-5">
                <h2 className="text-lg font-semibold tracking-tight text-balance">{t('landingActionTitle')}</h2>

                <div className="space-y-3.5">
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={handleGuestEnter}
                      className={`min-h-11 w-full rounded-[8px] px-4 font-medium text-sm flex items-center justify-between gap-2 transition-colors duration-150 ease-out ${classes.focusRing} active:scale-[0.99] ${classes.accentBtn}`}
                    >
                      <span>{t('tryDemo')}</span>
                      <ArrowRight size={16} strokeWidth={1.7} />
                    </button>
                    <p className={`text-xs leading-5 text-pretty ${classes.tertiaryText}`}>{t('tryDemoHint')}</p>
                  </div>

                  {!USE_LOCAL_DATA ? (
                    <div className={`space-y-1.5 pt-3.5 border-t ${classes.hairline}`}>
                      <button
                        type="button"
                        onClick={() => setView('server')}
                        className={`min-h-11 w-full rounded-[8px] border px-4 font-medium text-sm flex items-center justify-between gap-2 transition-colors duration-150 ease-out ${classes.focusRing} active:scale-[0.99] ${classes.border} ${classes.text} ${classes.buttonHover}`}
                      >
                        <span className="inline-flex items-center gap-2">
                          <Server size={15} strokeWidth={1.6} />
                          <span>{t('signInSelfHosted')}</span>
                        </span>
                        <ArrowRight size={15} strokeWidth={1.6} className={classes.mutedText} />
                      </button>
                      <p className={`text-xs leading-5 text-pretty ${classes.tertiaryText}`}>{t('signInSelfHostedHint')}</p>
                    </div>
                  ) : (
                    <p className={`pt-2 text-xs leading-5 text-pretty border-t ${classes.hairline} ${classes.tertiaryText}`}>
                      {t('staticServerUnavailable')}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <Spinner spinning={loading} delay={300}>
                <form className="flex flex-col" onSubmit={(e) => void handleSubmit(e)} noValidate>
                  <button
                    type="button"
                    onClick={() => setView('landing')}
                    className={`self-start mb-2 sm:mb-4 inline-flex min-h-10 sm:min-h-0 items-center gap-1.5 rounded-[8px] px-2 py-1 -ml-2 text-xs font-medium transition-colors ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
                  >
                    <ArrowLeft size={14} strokeWidth={1.6} />
                    <span>{t('backToEntry')}</span>
                  </button>

                  <div className="space-y-2">
                    <h2 className="font-editorial-serif text-2xl">
                      {mode === 'signin'
                        ? t('signInTitle', { name: WEBUI_NAME })
                        : t('signUpTitle', { name: WEBUI_NAME })}
                    </h2>
                    {mode === 'signup' && (
                      <div className={`flex items-start gap-2 text-xs leading-5 ${classes.mutedText}`}>
                        <Info size={15} strokeWidth={1.6} className="mt-0.5 shrink-0" />
                        <span>{t('serverSyncNotice')}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col my-4 gap-3 sm:my-5 sm:gap-3.5 [@media(max-height:620px)]:my-3 [@media(max-height:620px)]:gap-2">
                    {mode === 'signup' && (
                      <div>
                        <label className={`block text-xs font-medium text-left mb-1.5 ${classes.mutedText}`}>
                          {t('Name')}
                        </label>
                        <input
                          value={name}
                          onChange={bind(setName, 'name')}
                          type="text"
                          className={`h-11 sm:h-10 px-3 rounded-[8px] w-full text-[16px] sm:text-sm outline-none border transition-colors duration-150 ease-out ${classes.focusRing} ${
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
                      <label className={`block text-xs font-medium text-left mb-1.5 ${classes.mutedText}`}>
                        {t('Email')}
                      </label>
                      <input
                        value={email}
                        onChange={bind(setEmail, 'email')}
                        type="email"
                        className={`h-11 sm:h-10 px-3 rounded-[8px] w-full text-[16px] sm:text-sm outline-none border transition-colors duration-150 ease-out ${classes.focusRing} ${
                          errors.email ? errorBorder : classes.input
                        }`}
                        autoComplete="email"
                        placeholder={t('Enter Your Email')}
                        aria-invalid={Boolean(errors.email)}
                      />
                      <FieldError message={errors.email} />
                    </div>

                    <div>
                      <div className={`flex items-center justify-between gap-2 mb-1.5 text-xs ${classes.mutedText}`}>
                        <label className="font-medium">{t('Password')}</label>
                        {mode === 'signup' && !errors.password && <span>{t('passwordHint')}</span>}
                      </div>
                      <LoginPasswordInput
                        value={password}
                        onChange={bind(setPassword, 'password')}
                        placeholder={t('Enter Your Password')}
                        autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                        classes={classes}
                        error={errors.password}
                        t={t}
                      />
                      <FieldError message={errors.password} />
                    </div>

                    {mode === 'signup' && (
                      <div>
                        <label className={`block text-xs font-medium text-left mb-1.5 ${classes.mutedText}`}>
                          {t('Confirm Password')}
                        </label>
                        <LoginPasswordInput
                          value={confirmPassword}
                          onChange={bind(setConfirmPassword, 'confirmPassword')}
                          placeholder={t('Enter Your Password Again')}
                          autoComplete="new-password"
                          classes={classes}
                          error={errors.confirmPassword}
                          t={t}
                        />
                        <FieldError message={errors.confirmPassword} />
                      </div>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    <button
                      className={`min-h-11 sm:min-h-10 w-full rounded-[8px] font-medium text-sm transition-colors duration-150 ease-out ${classes.focusRing} active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed disabled:active:scale-100 ${classes.accentBtn}`}
                      type="submit"
                      disabled={loading}
                    >
                      {loading
                        ? t('submitting')
                        : mode === 'signin'
                          ? t('Sign in')
                          : t('Create Account')}
                    </button>

                    <div className={`pt-1 text-xs ${classes.mutedText}`}>
                      {mode === 'signin' ? t('Dont have an account?') : t('Already have an account?')}
                      <button
                        className={`font-medium underline underline-offset-4 ml-1 ${classes.text} ${classes.focusRing}`}
                        type="button"
                        onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')}
                      >
                        {mode === 'signin' ? t('Sign up') : t('Sign in')}
                      </button>
                    </div>
                  </div>
                </form>
              </Spinner>
            )}
          </section>
        </div>
      </main>
    </div>
  );
};

export default LoginSignupForm;
