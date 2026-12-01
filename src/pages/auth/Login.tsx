import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Tabs } from '@/components/ui/Tabs';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { FcGoogle } from 'react-icons/fc';
import { authService } from '@/services/auth.service';
import { Turnstile } from '@/components/security/Turnstile';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';

const emailSchema = z.object({
  email: z.string().email('Enter a valid email'),
  password: z.string().min(6, 'Minimum 6 characters'),
});
type EmailForm = z.infer<typeof emailSchema>;
const resetEmailSchema = z.string().trim().email('Enter a valid email');

export default function Login() {
  const [mode, setMode] = useState<'email' | 'phone'>('email');
  const [searchParams] = useSearchParams();
  const mfaRequired = useAuthStore((s) => s.mfaRequired);
  const [mfaStep, setMfaStep] = useState(() => searchParams.get('mfa') === '1' || mfaRequired);
  const [mfaCode, setMfaCode] = useState('');

  useEffect(() => {
    if (searchParams.get('mfa') === '1' || mfaRequired) {
      setMfaStep(true);
    }
  }, [mfaRequired, searchParams]);
  const [resetMode, setResetMode] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetSent, setResetSent] = useState(false);
  const [phone, setPhone] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState('');
  const [captcha, setCaptcha] = useState<string>();
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [authError, setAuthError] = useState<string | null>(null);
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null);
  const [resendingConfirmation, setResendingConfirmation] = useState(false);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useUiStore((s) => s.toast);
  const init = useAuthStore((s) => s.init);
  const onCaptchaVerify = useCallback((token: string) => setCaptcha(token || undefined), []);

  const from = (location.state as { from?: { pathname?: string; search?: string } } | null)?.from;
  const redirectTarget =
    from?.pathname && from.pathname.startsWith('/app')
      ? `${from.pathname}${from.search ?? ''}`
      : '/app';
  const redirectNotice =
    from?.pathname === '/app/directory'
      ? 'Please sign in to browse the Doctor Directory and book consultations.'
      : from?.pathname === '/app/appointments'
        ? 'Please sign in to view or book appointments.'
        : from?.pathname
          ? 'Please sign in to continue.'
          : null;

  const { register, handleSubmit, formState: { errors } } = useForm<EmailForm>({ resolver: zodResolver(emailSchema) });

  const afterPrimaryAuth = async () => {
    if (await authService.needsMfaChallenge()) { setMfaStep(true); return; }
    await init();
    navigate(redirectTarget, { replace: true });
  };

  const onEmail = async (values: EmailForm) => {
    setBusy(true);
    setAuthError(null);
    setUnconfirmedEmail(null);
    const trimmedEmail = values.email.trim();
    const { error } = await authService.signInEmail(trimmedEmail, values.password, captcha);
    setBusy(false);
    if (error) {
      setCaptcha(undefined);
      setTurnstileResetKey((k) => k + 1);
      const isUnconfirmed = /email not confirmed/i.test(error.message);
      const isInvalidCreds = /invalid login credentials/i.test(error.message);
      const message = isUnconfirmed
        ? 'Please confirm your email address before signing in. Check your inbox or spam folder.'
        : isInvalidCreds
          ? 'Invalid email or password. Use the eye icon to verify your password or reset it below.'
          : error.message;
      setUnconfirmedEmail(isUnconfirmed ? trimmedEmail : null);
      setAuthError(message);
      toast('error', message);
      return;
    }
    await afterPrimaryAuth();
  };

  const onResendConfirmation = async () => {
    if (!unconfirmedEmail) return;
    setResendingConfirmation(true);
    const { error } = await authService.resendConfirmationEmail(unconfirmedEmail);
    setResendingConfirmation(false);
    if (error) {
      toast('error', error.message);
      setAuthError(error.message);
      return;
    }
    toast('success', `Confirmation link sent to ${unconfirmedEmail}.`);
  };

  const onRequestReset = async () => {
    const parsedEmail = resetEmailSchema.safeParse(resetEmail);
    if (!parsedEmail.success) {
      toast('error', 'Enter a valid email address');
      return;
    }
    setBusy(true);
    const { error } = await authService.resetPassword(parsedEmail.data);
    setBusy(false);
    if (error) return toast('error', error.message);
    setResetSent(true);
  };

  const onMfa = async () => {
    setBusy(true);
    try {
      const { error } = await authService.verifyMfaTotp(mfaCode);
      if (error) throw error;
      await init();
      navigate(redirectTarget, { replace: true });
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Invalid code');
    } finally { setBusy(false); }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-soft px-4 py-8 sm:p-4 dark:bg-surface-dark">
      <Card className="w-full max-w-md p-5 sm:p-8 shadow-card">
        <h1 className="text-2xl font-semibold tracking-tight">
          {mfaStep ? 'Two-factor verification' : resetMode ? 'Reset password' : 'Welcome back'}
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          {mfaStep
            ? 'Enter the 6-digit code from your authenticator app.'
            : resetMode
              ? 'We will email a password recovery link to your verified account address.'
              : 'Sign in to your MedSphere account.'}
        </p>

        {mfaStep ? (
          <div className="mt-6 space-y-4">
            <Input label="Authenticator code" inputMode="numeric" maxLength={6} value={mfaCode}
              onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ''))} placeholder="123456" autoFocus />
            <Button className="w-full" loading={busy} disabled={mfaCode.length !== 6} onClick={() => void onMfa()}>Verify</Button>
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              disabled={busy}
              onClick={() => void useAuthStore.getState().signOut().then(() => { setMfaStep(false); setMfaCode(''); })}
            >
              Sign out / Use another account
            </Button>
          </div>
        ) : resetMode ? (
          <div className="mt-6 space-y-4">
            {resetSent ? (
              <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
                If an account exists for {resetEmail}, a password recovery link has been sent to your inbox.
              </p>
            ) : (
              <>
                <Input
                  id="reset_email"
                  label="Account email"
                  type="email"
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="you@example.com"
                />
                <Button type="button" className="w-full" loading={busy} onClick={() => void onRequestReset()}>
                  Send reset link
                </Button>
              </>
            )}
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              onClick={() => {
                setResetMode(false);
                setResetSent(false);
              }}
            >
              Back to sign in
            </Button>
          </div>
        ) : (
          <>
            {redirectNotice && (
              <div
                role="status"
                className="mt-4 rounded-xl border border-brand-200 bg-brand-50/70 px-3.5 py-2.5 text-xs font-medium text-brand-800 dark:border-brand-900/50 dark:bg-brand-950/30 dark:text-brand-200"
              >
                {redirectNotice}
              </div>
            )}
            <div className="mt-6">
              <Tabs
                tabs={[{ id: 'email', label: 'Email' }, { id: 'phone', label: 'Phone OTP' }]}
                active={mode}
                onChange={(nextMode) => {
                  setMode(nextMode);
                  setAuthError(null);
                  setUnconfirmedEmail(null);
                }}
              />
            </div>

            {authError && (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs font-medium text-danger"
              >
                <p>{authError}</p>
                {unconfirmedEmail && (
                  <button
                    type="button"
                    disabled={resendingConfirmation}
                    onClick={() => void onResendConfirmation()}
                    className="mt-1.5 inline-flex font-semibold underline hover:no-underline disabled:opacity-60"
                  >
                    {resendingConfirmation ? 'Sending confirmation email…' : 'Resend confirmation email'}
                  </button>
                )}
              </div>
            )}

            {mode === 'email' ? (
              <form onSubmit={handleSubmit(onEmail)} className="mt-5 space-y-4" noValidate>
                <Input
                  id="email"
                  label="Email"
                  type="email"
                  autoComplete="username"
                  spellCheck={false}
                  required
                  error={errors.email?.message}
                  {...register('email')}
                />
                <Input
                  id="password"
                  label="Password"
                  type="password"
                  autoComplete="current-password"
                  minLength={6}
                  required
                  error={errors.password?.message}
                  {...register('password')}
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setResetMode(true);
                      setResetSent(false);
                      setAuthError(null);
                    }}
                    className="text-xs font-medium text-brand-600 hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <Turnstile onVerify={onCaptchaVerify} resetKey={turnstileResetKey} />
                <Button type="submit" className="w-full" loading={busy}>Sign in</Button>
              </form>
            ) : (
              <div className="mt-5 space-y-4">
                {!otpSent ? (
                  <>
                    <Input id="phone" label="Phone (E.164)" placeholder="+8801XXXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} />
                    <Turnstile onVerify={onCaptchaVerify} resetKey={turnstileResetKey} />
                    <Button className="w-full" loading={busy} onClick={async () => {
                      setBusy(true);
                      setAuthError(null);
                      const { error } = await authService.sendPhoneOtp(phone, captcha);
                      setBusy(false);
                      if (error) {
                        setCaptcha(undefined);
                        setTurnstileResetKey((k) => k + 1);
                        setAuthError(error.message);
                        return toast('error', error.message);
                      }
                      setOtpSent(true);
                    }}>Send OTP</Button>
                  </>
                ) : (
                  <>
                    <Input id="otp" label="6-digit code" inputMode="numeric" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} />
                    <Button className="w-full" loading={busy} onClick={async () => {
                      setBusy(true);
                      setAuthError(null);
                      const { error } = await authService.verifyPhoneOtp(phone, otp);
                      setBusy(false);
                      if (error) {
                        setAuthError(error.message);
                        return toast('error', error.message);
                      }
                      await afterPrimaryAuth();
                    }}>Verify & sign in</Button>
                  </>
                )}
              </div>
            )}

            <div className="my-5 flex items-center gap-3 text-xs text-slate-400">
              <span className="h-px flex-1 bg-slate-200 dark:bg-white/10" /> or <span className="h-px flex-1 bg-slate-200 dark:bg-white/10" />
            </div>
            <Button
              variant="secondary"
              className="w-full"
              onClick={async () => {
                setAuthError(null);
                const { error } = await authService.signInGoogle();
                if (error) {
                  setAuthError(error.message);
                  toast('error', error.message);
                }
              }}
            >
              <FcGoogle className="h-5 w-5" /> Continue with Google
            </Button>
            <p className="mt-5 text-center text-sm text-slate-500">
              New here? <Link to="/register" className="font-medium text-brand-600 hover:underline">Create an account</Link>
            </p>

            {import.meta.env.DEV && (
              <div className="mt-5 rounded-xl border border-amber-300/80 bg-amber-50/70 p-3 dark:border-amber-700/60 dark:bg-amber-950/30">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">⚡ Local Dev Quick Logins</span>
                  <span className="text-[10px] font-medium text-amber-600 dark:text-amber-400">Dev only</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {[
                    { role: 'citizen', label: '🧑 Citizen' },
                    { role: 'doctor', label: '👨‍⚕️ Doctor' },
                    { role: 'hospital', label: '🏥 Hospital' },
                    { role: 'emergency_operator', label: '🚨 Operator' },
                    { role: 'ambulance_driver', label: '🚑 Ambulance' },
                    { role: 'admin', label: '🛡️ Admin' },
                  ].map((item) => (
                    <button
                      key={item.role}
                      type="button"
                      onClick={async () => {
                        localStorage.setItem('dev_bypass', '1');
                        localStorage.setItem('dev_role', item.role);
                        await init();
                        void navigate(redirectTarget, { replace: true });
                      }}
                      className="rounded-lg border border-amber-200 bg-white/90 px-2 py-1.5 text-xs font-medium text-amber-900 shadow-sm transition hover:bg-amber-100 dark:border-amber-800/80 dark:bg-slate-900 dark:text-amber-200"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
