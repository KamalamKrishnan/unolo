import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ExternalLink, Lock, Mail } from 'lucide-react';
import { loginSchema, type LoginInput } from '@fieldops/shared';
import { useAuth } from '@/contexts/SessionContext';
import { safeRedirect } from '@/app/RouteGuards';
import { ApiError } from '@/services/api';
import { AuthLayout } from '@/layouts/AuthLayout';
import { Button, PasswordField, TextField, Tooltip } from '@/components/ui';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await login(values);
      navigate(safeRedirect(new URLSearchParams(location.search).get('redirect')), { replace: true });
    } catch (e) {
      if (e instanceof ApiError && e.fields) {
        for (const [k, msg] of Object.entries(e.fields)) if (k === 'email' || k === 'password') setError(k, { message: msg });
      }
      setFormError(e instanceof ApiError ? e.message : 'Sign-in failed. Please try again.');
    }
  });

  return (
    <AuthLayout>
      <h1 className="mb-6 text-[32px] font-medium leading-tight text-ink">Login</h1>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {formError && (
          <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            {formError}
          </p>
        )}
        <TextField
          label={<span className="text-xs font-semibold">Email</span>}
          type="email"
          autoComplete="username"
          placeholder="Enter Username"
          leftIcon={<Mail />}
          error={errors.email?.message}
          {...register('email')}
        />
        <PasswordField
          label={<span className="text-xs font-semibold">Password</span>}
          placeholder="Enter Password"
          leftIcon={<Lock />}
          error={errors.password?.message}
          {...register('password')}
        />
        <Link to="/forgot-password" className="mt-2 self-start text-sm font-medium text-primary hover:underline">
          Forgot Password?
        </Link>
        <Button type="submit" fullWidth loading={isSubmitting} className="mt-6">
          {isSubmitting ? 'Signing in…' : 'Login'}
        </Button>
      </form>
      <div className="mt-4 flex justify-center">
        <Tooltip content="Single sign-on is not configured for this workspace.">
          <span tabIndex={0} className="inline-flex cursor-not-allowed items-center gap-2 rounded text-sm text-ink-muted" aria-disabled="true">
            Continue with Single Sign-On <ExternalLink className="h-4 w-4" aria-hidden />
            <span className="sr-only"> (not configured)</span>
          </span>
        </Tooltip>
      </div>
    </AuthLayout>
  );
}
