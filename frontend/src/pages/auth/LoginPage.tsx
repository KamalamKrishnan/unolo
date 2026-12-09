import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { Lock, Mail, ShieldCheck } from 'lucide-react';
import { loginSchema, SSO_ERROR_MESSAGES, SSO_ERRORS, type LoginInput, type SsoError, type SsoStatusDTO } from '@fieldops/shared';
import { useAuth } from '@/contexts/SessionContext';
import { safeRedirect } from '@/app/RouteGuards';
import { api, ApiError } from '@/services/api';
import { AuthLayout } from '@/layouts/AuthLayout';
import { Button, PasswordField, TextField } from '@/components/ui';
import { brand } from '@/config/brand';

const API_ROOT = (import.meta.env.VITE_API_URL ?? '') + '/api/v1';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const redirectTo = safeRedirect(params.get('redirect'));
  const ssoError = params.get('sso_error');
  const [formError, setFormError] = useState<string | null>(ssoError && (SSO_ERRORS as readonly string[]).includes(ssoError) ? SSO_ERROR_MESSAGES[ssoError as SsoError] : null);
  const [ssoStarting, setSsoStarting] = useState(false);
  // Only offered when at least one workspace has SSO configured; otherwise no button is shown at all.
  const sso = useQuery({ queryKey: ['auth', 'sso-status'], queryFn: ({ signal }) => api.get<SsoStatusDTO>('/auth/sso/status', signal), staleTime: 5 * 60_000, retry: false });
  const {
    register,
    handleSubmit,
    setError,
    trigger,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await login(values);
      navigate(redirectTo, { replace: true });
    } catch (e) {
      if (e instanceof ApiError && e.fields) {
        for (const [k, msg] of Object.entries(e.fields)) if (k === 'email' || k === 'password') setError(k, { message: msg });
      }
      setFormError(e instanceof ApiError ? e.message : 'Sign-in failed. Please try again.');
    }
  });

  /** SSO needs only the email: its domain selects the workspace and identity provider. */
  const startSso = async () => {
    setFormError(null);
    if (!(await trigger('email'))) {
      setError('email', { message: errors.email?.message ?? 'Enter your work email to continue with single sign-on' });
      return;
    }
    setSsoStarting(true);
    const q = new URLSearchParams({ email: getValues('email').trim(), redirect: redirectTo });
    window.location.assign(`${API_ROOT}/auth/sso/start?${q.toString()}`);
  };

  const busy = isSubmitting || ssoStarting;
  return (
    <AuthLayout>
      <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.02em] text-ink">Welcome back</h1>
      <p className="mt-1.5 text-sm text-ink-muted">Sign in to your {brand.name} workspace.</p>

      <form onSubmit={onSubmit} noValidate className="mt-8 flex flex-col gap-4">
        {formError && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2.5 text-sm text-danger-ink">
            {formError}
          </p>
        )}
        <TextField
          label="Email address"
          type="email"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="Enter your email address"
          leftIcon={<Mail />}
          error={errors.email?.message}
          {...register('email')}
        />
        <div className="flex flex-col gap-1.5">
          <PasswordField label="Password" placeholder="Enter your password" leftIcon={<Lock />} error={errors.password?.message} {...register('password')} />
          <Link to="/forgot-password" className="self-end text-sm font-medium text-primary hover:underline">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" fullWidth loading={isSubmitting} disabled={busy} className="mt-2 h-10">
          {isSubmitting ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>

      {sso.data?.available && (
        <>
          <div className="my-6 flex items-center gap-3 text-xs text-ink-muted" aria-hidden>
            <span className="h-px flex-1 bg-line" />
            or
            <span className="h-px flex-1 bg-line" />
          </div>
          <Button type="button" variant="outline" fullWidth onClick={() => void startSso()} loading={ssoStarting} disabled={busy} leftIcon={<ShieldCheck />} className="h-10">
            {ssoStarting ? 'Redirecting to your identity provider…' : 'Continue with Single Sign-On'}
          </Button>
          <p className="mt-2 text-center text-xs text-ink-muted">Uses your work email to find your organization’s sign-in.</p>
        </>
      )}
    </AuthLayout>
  );
}
