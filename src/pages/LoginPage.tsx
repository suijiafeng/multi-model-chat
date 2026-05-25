import { useState, useEffect, useId, type ChangeEvent, type FormEvent } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Info, Loader2 } from 'lucide-react';
import NavHeader from '../components/NavHeader';
import AppLogo from '../components/AppLogo';
import { Input, PasswordInput, Spinner } from '../components/ui';
import { useLanguage, useAuth } from '../hooks';
import { useTheme } from '../contexts/ThemeContext';
import { getAuthConfig, userSignIn, userSignUp } from '../apis/auths';
import { userStore } from '../store';
import { consumeExpiredFlag } from '../utils/session';
import { reloadForCurrentUser } from '../store/llmConfig';
import { clearBackendProfilesCache } from '../store/backendProfiles';
import { toast } from '../utils/toast';
import { USE_LOCAL_DATA } from '../constants';
import { getErrorMessage, isRecord } from '../types';

const MIN_PASSWORD_LENGTH = 6;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const FieldError = ({ id, message: msg }: { id: string; message?: string }) =>
  msg ? (
    <div id={id} className="mt-1.5 text-xs text-[#9e3528] dark:text-[#e58f82]" role="alert">
      {msg}
    </div>
  ) : null;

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
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [allowSignup, setAllowSignup] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});
  const [loading, setLoading] = useState(false);
  const { isLoggedIn } = useAuth();

  const nameId = useId();
  const nameErrId = useId();
  const emailId = useId();
  const emailErrId = useId();
  const passwordId = useId();
  const passwordErrId = useId();
  const confirmId = useId();
  const confirmErrId = useId();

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

  const validateField = (field: keyof FormErrors): string | undefined => {
    if (field === 'name' && mode === 'signup' && !name.trim()) return t('nameRequired');
    if (field === 'email') {
      if (!email.trim()) return t('emailRequired');
      if (!EMAIL_PATTERN.test(email.trim())) return t('emailInvalid');
    }
    if (field === 'password') {
      if (!password) return t('passwordRequired');
      if (mode === 'signup' && password.length < MIN_PASSWORD_LENGTH) return t('passwordTooShort');
    }
    if (field === 'confirmPassword' && mode === 'signup' && confirmPassword !== password) {
      return t('passwordMismatch');
    }
    return undefined;
  };

  const handleBlur = (field: keyof FormErrors) => {
    const val =
      field === 'name'
        ? name
        : field === 'email'
          ? email
          : field === 'password'
            ? password
            : confirmPassword;
    if (!val && !errors[field]) return;
    const err = validateField(field);
    setErrors((prev) => (prev[field] === err ? prev : { ...prev, [field]: err }));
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
    const fields: Array<keyof FormErrors> =
      mode === 'signup' ? ['name', 'email', 'password', 'confirmPassword'] : ['email', 'password'];
    for (const field of fields) {
      const err = validateField(field);
      if (err) next[field] = err;
    }
    return next;
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (loading || USE_LOCAL_DATA) return;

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
      clearBackendProfilesCache();
      navigate(redirectTo, { replace: true });
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, t('somethingWentWrong')));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (USE_LOCAL_DATA) return;
    let active = true;
    getAuthConfig()
      .then((cfg) => {
        if (!active) return;
        setAllowSignup(cfg.allowSignup);
        if (!cfg.allowSignup) setMode('signin');
      })
      .catch(() => {
        if (active) setAllowSignup(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isLoggedIn) return;
    const timer = window.setTimeout(() => navigate(redirectTo, { replace: true }), 400);
    return () => window.clearTimeout(timer);
  }, [isLoggedIn, navigate, redirectTo]);

  useEffect(() => {
    const pageTitle = mode === 'signin' ? t('Sign in') : t('Sign up');
    document.title = `${pageTitle} · ${WEBUI_NAME}`;
    return () => {
      document.title = WEBUI_NAME;
    };
  }, [mode, t, WEBUI_NAME]);

  useEffect(() => {
    if (consumeExpiredFlag()) {
      toast.warning(t('sessionExpired'));
    }
  }, [t]);

  return (
    <div
      className={`${classes.bg} ${classes.text} ${classes.themeTransition} min-h-[100dvh] w-full flex flex-col pb-[max(1.5rem,env(safe-area-inset-bottom))]`}
    >
      <header
        className={`h-[calc(3.5rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] px-4 md:px-6 flex items-center justify-between flex-shrink-0 border-b ${classes.hairline}`}
      >
        <AppLogo name={WEBUI_NAME} />
        <NavHeader />
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-8 sm:py-12">
        {isLoggedIn ? (
          <div role="status" className={`flex items-center gap-2.5 text-sm ${classes.mutedText}`}>
            <Loader2 size={16} strokeWidth={1.6} className="animate-spin" />
            <span>{t('alreadyLoggedIn')}</span>
          </div>
        ) : (
          <section
            className={`w-full max-w-[392px] rounded-[16px] border p-6 sm:p-7 ${classes.elevated} ${classes.border} ${
              isDark
                ? 'shadow-[0_14px_32px_-16px_rgba(0,0,0,0.48)]'
                : 'shadow-[0_10px_26px_-16px_rgba(31,29,26,0.12)]'
            }`}
          >
            <Spinner spinning={loading} delay={300}>
              <form className="flex flex-col" onSubmit={(e) => void handleSubmit(e)} noValidate>
                <div className="space-y-1.5">
                  <h1 className="font-editorial-serif text-2xl tracking-[-0.015em]">
                    {mode === 'signin'
                      ? t('signInTitle', { name: WEBUI_NAME })
                      : t('signUpTitle', { name: WEBUI_NAME })}
                  </h1>
                  {USE_LOCAL_DATA && (
                    <div
                      role="alert"
                      className={`mt-2 flex items-start gap-2 rounded-[10px] border px-3 py-2 text-xs leading-5 ${classes.errorNotice}`}
                    >
                      <Info size={15} strokeWidth={1.6} className="mt-0.5 shrink-0" />
                      <span>{t('staticServerUnavailable')}</span>
                    </div>
                  )}
                </div>

                <div className="flex flex-col my-5 gap-3.5 [@media(max-height:620px)]:my-3.5 [@media(max-height:620px)]:gap-2.5">
                  {mode === 'signup' && (
                    <div>
                      <label
                        htmlFor={nameId}
                        className={`block text-xs font-medium text-left mb-1.5 ${classes.mutedText}`}
                      >
                        {t('Name')}
                      </label>
                      <Input
                        id={nameId}
                        value={name}
                        onChange={bind(setName, 'name')}
                        onBlur={() => handleBlur('name')}
                        type="text"
                        autoComplete="name"
                        placeholder={t('Enter Your Full Name')}
                        status={errors.name ? 'error' : undefined}
                        aria-invalid={Boolean(errors.name)}
                        aria-describedby={errors.name ? nameErrId : undefined}
                        className="h-11 sm:h-10"
                      />
                      <FieldError id={nameErrId} message={errors.name} />
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor={emailId}
                      className={`block text-xs font-medium text-left mb-1.5 ${classes.mutedText}`}
                    >
                      {t('Email')}
                    </label>
                    <Input
                      id={emailId}
                      value={email}
                      onChange={bind(setEmail, 'email')}
                      onBlur={() => handleBlur('email')}
                      type="email"
                      autoComplete="email"
                      placeholder={t('Enter Your Email')}
                      status={errors.email ? 'error' : undefined}
                      aria-invalid={Boolean(errors.email)}
                      aria-describedby={errors.email ? emailErrId : undefined}
                      className="h-11 sm:h-10"
                    />
                    <FieldError id={emailErrId} message={errors.email} />
                  </div>

                  <div>
                    <div className={`flex items-center justify-between gap-2 mb-1.5 text-xs ${classes.mutedText}`}>
                      <label htmlFor={passwordId} className="font-medium">
                        {t('Password')}
                      </label>
                      {mode === 'signup' && !errors.password && <span>{t('passwordHint')}</span>}
                    </div>
                    <PasswordInput
                      id={passwordId}
                      value={password}
                      onChange={bind(setPassword, 'password')}
                      onBlur={() => handleBlur('password')}
                      placeholder={t('Enter Your Password')}
                      autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                      status={errors.password ? 'error' : undefined}
                      aria-invalid={Boolean(errors.password)}
                      aria-describedby={errors.password ? passwordErrId : undefined}
                      className="h-11 sm:h-10"
                    />
                    <FieldError id={passwordErrId} message={errors.password} />
                  </div>

                  {mode === 'signup' && (
                    <div>
                      <label
                        htmlFor={confirmId}
                        className={`block text-xs font-medium text-left mb-1.5 ${classes.mutedText}`}
                      >
                        {t('Confirm Password')}
                      </label>
                      <PasswordInput
                        id={confirmId}
                        value={confirmPassword}
                        onChange={bind(setConfirmPassword, 'confirmPassword')}
                        onBlur={() => handleBlur('confirmPassword')}
                        placeholder={t('Enter Your Password Again')}
                        autoComplete="new-password"
                        status={errors.confirmPassword ? 'error' : undefined}
                        aria-invalid={Boolean(errors.confirmPassword)}
                        aria-describedby={errors.confirmPassword ? confirmErrId : undefined}
                        className="h-11 sm:h-10"
                      />
                      <FieldError id={confirmErrId} message={errors.confirmPassword} />
                    </div>
                  )}
                </div>

                <div className="space-y-3">
                  <button
                    className={`min-h-11 sm:min-h-10 w-full rounded-[8px] font-medium text-sm transition-colors duration-150 ease-out ${classes.focusRing} active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed disabled:active:scale-100 ${classes.accentBtn}`}
                    type="submit"
                    disabled={loading || USE_LOCAL_DATA}
                  >
                    {loading
                      ? t('submitting')
                      : mode === 'signin'
                        ? t('Sign in')
                        : t('Create Account')}
                  </button>

                  {allowSignup && !USE_LOCAL_DATA && (
                    <div className={`flex items-center justify-center gap-1 text-xs ${classes.mutedText}`}>
                      <span>
                        {mode === 'signin' ? t('Dont have an account?') : t('Already have an account?')}
                      </span>
                      <button
                        className={`inline-flex min-h-9 max-sm:min-h-10 items-center rounded-[8px] px-2 font-medium underline underline-offset-4 transition-colors ${classes.text} ${classes.buttonHover} ${classes.focusRing}`}
                        type="button"
                        onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')}
                      >
                        {mode === 'signin' ? t('Sign up') : t('Sign in')}
                      </button>
                    </div>
                  )}
                </div>
              </form>
            </Spinner>
          </section>
        )}
      </main>
    </div>
  );
};

export default LoginSignupForm;
