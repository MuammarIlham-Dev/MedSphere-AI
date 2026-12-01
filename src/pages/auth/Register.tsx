import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input, Select } from '@/components/ui/Input';
import { useCallback, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { authService } from '@/services/auth.service';
import { Turnstile } from '@/components/security/Turnstile';
import { useUiStore } from '@/stores/uiStore';

const CITIZEN_CITIES = [
  'Dhaka',
  'Chittagong',
  'Rajshahi',
  'Sylhet',
  'Khulna',
  'Rangpur',
  'Mymensingh',
  'Barishal',
];

const schema = z.object({
  full_name: z.string().min(2, 'Enter your full name'),
  email: z.string().email('Enter a valid email'),
  password: z.string().min(6, 'Minimum 6 characters'),
  role: z.enum(['citizen', 'doctor', 'hospital', 'laboratory', 'pharmacy', 'blood_bank', 'volunteer']),
  dob: z.string().optional(),
  gender: z.enum(['', 'male', 'female', 'other']).optional(),
  city: z.string().optional(),
});
type Form = z.infer<typeof schema>;

const STAFF_ROLES = new Set(['doctor', 'hospital', 'laboratory', 'pharmacy', 'blood_bank']);

export default function Register() {
  const [captcha, setCaptcha] = useState<string>();
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [authError, setAuthError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const navigate = useNavigate();
  const toast = useUiStore((s) => s.toast);
  const onCaptchaVerify = useCallback((token: string) => setCaptcha(token || undefined), []);
  const { register, handleSubmit, watch, formState: { errors } } = useForm<Form>({
    resolver: zodResolver(schema),
    defaultValues: { role: 'citizen', dob: '', gender: '', city: '' },
  });
  const role = watch('role');

  const onSubmit = async (values: Form) => {
    setBusy(true);
    setAuthError(null);
    const trimmedEmail = values.email.trim();
    const hasDemographics =
      values.role === 'citizen' &&
      Boolean(values.dob?.trim() || values.gender || values.city?.trim());
    const demographics = hasDemographics
      ? {
          dob: values.dob?.trim() || undefined,
          gender: (values.gender || undefined) as 'male' | 'female' | 'other' | undefined,
          city: values.city?.trim() || undefined,
        }
      : undefined;
    const { error } = demographics
      ? await authService.signUpEmail(
          trimmedEmail,
          values.password,
          values.full_name.trim(),
          values.role,
          captcha,
          demographics,
        )
      : await authService.signUpEmail(
          trimmedEmail,
          values.password,
          values.full_name.trim(),
          values.role,
          captcha,
        );
    setBusy(false);
    if (error) {
      setCaptcha(undefined);
      setTurnstileResetKey((k) => k + 1);
      setAuthError(error.message);
      return toast('error', error.message);
    }
    setDone(true);
  };

  if (done) {
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <Card className="w-full max-w-md p-8 text-center">
          <h1 className="text-xl font-semibold">Check your inbox</h1>
          <p className="mt-2 text-sm text-slate-500">
            We sent a confirmation link to your email.
            {STAFF_ROLES.has(role) && ' After confirming, your professional access request will be retained for administrative onboarding; operational access remains disabled until provisioned.'}
          </p>
          <Button className="mt-6" onClick={() => navigate('/login')}>Back to sign in</Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-soft px-4 py-8 sm:p-4 dark:bg-surface-dark">
      <Card className="w-full max-w-md p-5 sm:p-8 shadow-card">
        <h1 className="text-2xl font-semibold tracking-tight">Create your account</h1>
        <p className="mt-1 text-sm text-slate-500">Your Digital Health ID is generated automatically.</p>
        <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" noValidate>
          {authError && (
            <div
              role="alert"
              className="rounded-xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs font-medium text-danger"
            >
              {authError}
            </div>
          )}
          <Input
            id="full_name"
            label="Full name"
            autoComplete="name"
            required
            error={errors.full_name?.message}
            {...register('full_name')}
          />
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
          <div className="space-y-1">
            <Input
              id="password"
              label="Password"
              type="password"
              autoComplete="new-password"
              minLength={6}
              required
              aria-describedby="password-hint"
              error={errors.password?.message}
              {...register('password')}
            />
            <p id="password-hint" className="text-xs text-slate-500 dark:text-slate-400">
              Minimum 6 characters.
            </p>
          </div>
          <Select id="role" label="I am joining as" error={errors.role?.message} {...register('role')}>
            <option value="citizen">Citizen</option>
            <option value="doctor">Doctor (requires verification)</option>
            <option value="hospital">Hospital (requires verification)</option>
            <option value="laboratory">Laboratory (requires verification)</option>
            <option value="pharmacy">Pharmacy (requires verification)</option>
            <option value="blood_bank">Blood Bank (requires verification)</option>
            <option value="volunteer">Volunteer</option>
          </Select>
          {role === 'citizen' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Input
                id="dob"
                label="Date of birth"
                type="date"
                max={new Date().toISOString().slice(0, 10)}
                {...register('dob')}
              />
              <Select id="gender" label="Biological sex" {...register('gender')}>
                <option value="">Select…</option>
                <option value="female">Female</option>
                <option value="male">Male</option>
                <option value="other">Other</option>
              </Select>
              <Select id="city" label="City" {...register('city')}>
                <option value="">Select city…</option>
                {CITIZEN_CITIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </Select>
            </div>
          )}
          {STAFF_ROLES.has(role) && (
            <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-700 dark:bg-amber-950 dark:text-amber-300">
              Professional signup is a request only. Your account remains a citizen until an administrator provisions the requested operational role and completes verification.
            </p>
          )}
          <Turnstile onVerify={onCaptchaVerify} resetKey={turnstileResetKey} />
          <Button type="submit" className="w-full" loading={busy}>Create account</Button>
        </form>
        <p className="mt-5 text-center text-sm text-slate-500">
          Already registered? <Link to="/login" className="font-medium text-brand-600 hover:underline">Sign in</Link>
        </p>
      </Card>
    </div>
  );
}
