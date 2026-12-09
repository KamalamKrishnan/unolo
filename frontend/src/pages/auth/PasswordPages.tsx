import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, CheckCircle2, Lock, Mail } from 'lucide-react';
import { forgotPasswordSchema, passwordPolicy, type ForgotPasswordInput } from '@fieldops/shared';
import { authApi } from '@/services/auth';
import { ApiError } from '@/services/api';
import { AuthLayout } from '@/layouts/AuthLayout';
import { Button, ButtonLink, PasswordField, TextField, useToast } from '@/components/ui';

function BackToLogin() {
  return (
    <Link to="/login" className="mb-6 inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
      <ArrowLeft className="h-4 w-4" aria-hidden /> Back to login
    </Link>
  );
}

export function ForgotPasswordPage() {
  const [sent, setSent] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordInput>({ resolver: zodResolver(forgotPasswordSchema), defaultValues: { email: '' } });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const res = await authApi.forgotPassword(values);
      setSent(res.message);
    } catch (e) {
      setFormError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  });

  return (
    <AuthLayout>
      <BackToLogin />
      <h1 className="mb-2 text-[28px] font-medium leading-tight">Forgot password</h1>
      {sent ? (
        <div role="status" className="mt-4 flex gap-3 rounded-md border border-success/40 bg-success-soft px-4 py-3 text-sm text-success-ink">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <span>{sent} The link expires in 60 minutes.</span>
        </div>
      ) : (
        <>
          <p className="mb-6 text-sm text-ink-muted">Enter the email you sign in with and we will send you a link to set a new password.</p>
          <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
            {formError && (
              <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-ink">
                {formError}
              </p>
            )}
            <TextField label="Email address" type="email" inputMode="email" autoComplete="username" placeholder="Enter your email address" leftIcon={<Mail />} error={errors.email?.message} {...register('email')} />
            <Button type="submit" fullWidth loading={isSubmitting}>
              Send reset link
            </Button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}

const resetFormSchema = z
  .object({ newPassword: passwordPolicy, confirm: z.string().min(1, 'Confirm your new password') })
  .refine((v) => v.newPassword === v.confirm, { message: 'Passwords do not match', path: ['confirm'] });
type ResetForm = z.infer<typeof resetFormSchema>;

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ResetForm>({ resolver: zodResolver(resetFormSchema), defaultValues: { newPassword: '', confirm: '' } });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await authApi.resetPassword({ token, newPassword: values.newPassword });
      toast.success('Password updated', 'Sign in with your new password.');
      navigate('/login', { replace: true });
    } catch (e) {
      if (e instanceof ApiError && e.fields?.newPassword) setError('newPassword', { message: e.fields.newPassword });
      setFormError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  });

  if (token.length < 20)
    return (
      <AuthLayout>
        <BackToLogin />
        <h1 className="mb-2 text-[28px] font-medium leading-tight">Reset link not valid</h1>
        <p className="mb-6 text-sm text-ink-muted">This link is incomplete or has expired. Request a new one.</p>
        <ButtonLink to="/forgot-password" className="w-full">
          Request a new link
        </ButtonLink>
      </AuthLayout>
    );

  return (
    <AuthLayout>
      <BackToLogin />
      <h1 className="mb-2 text-[28px] font-medium leading-tight">Set a new password</h1>
      <p className="mb-6 text-sm text-ink-muted">Use at least 8 characters with a letter and a number. You will be signed out on other devices.</p>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {formError && (
          <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            {formError}
          </p>
        )}
        <PasswordField label="New password" autoComplete="new-password" leftIcon={<Lock />} error={errors.newPassword?.message} {...register('newPassword')} />
        <PasswordField label="Confirm new password" autoComplete="new-password" leftIcon={<Lock />} error={errors.confirm?.message} {...register('confirm')} />
        <Button type="submit" fullWidth loading={isSubmitting}>
          Update password
        </Button>
      </form>
    </AuthLayout>
  );
}
