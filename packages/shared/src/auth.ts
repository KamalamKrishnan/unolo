import { z } from 'zod';
import type { BuiltInRole, DataScope, ModuleKey, Permission } from './permissions.js';

/** Shared by the login form and POST /auth/login so both validate identically. */
export const loginSchema = z.object({
  email: z.string({ error: 'Email is required' }).trim().min(1, 'Email is required').email('Enter a valid email address').max(254),
  password: z.string({ error: 'Password is required' }).min(1, 'Password is required').max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

/** Password policy: 8–128 chars, at least one letter and one number. */
export const passwordPolicy = z
  .string({ error: 'New password is required' })
  .min(8, 'Use at least 8 characters')
  .max(128, 'Use at most 128 characters')
  .regex(/[A-Za-z]/, 'Include at least one letter')
  .regex(/[0-9]/, 'Include at least one number');

export const changePasswordSchema = z
  .object({
    currentPassword: z.string({ error: 'Current password is required' }).min(1, 'Current password is required'),
    newPassword: passwordPolicy,
  })
  .refine((v) => v.currentPassword !== v.newPassword, { message: 'New password must be different', path: ['newPassword'] });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const forgotPasswordSchema = z.object({
  email: z.string({ error: 'Email is required' }).trim().min(1, 'Email is required').email('Enter a valid email address').max(254),
});
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.object({
  token: z.string({ error: 'This reset link is invalid' }).min(20, 'This reset link is invalid').max(200),
  newPassword: passwordPolicy,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

/** Shape returned by /auth/login and /auth/me. Never contains secrets. */
export interface SessionDTO {
  user: {
    id: string;
    name: string;
    email: string;
    roleKey: BuiltInRole | string;
    roleLabel: string;
    permissions: Permission[];
    scope: DataScope;
  };
  company: {
    id: string;
    name: string;
    plan: string;
    enabledModules: ModuleKey[];
    timezone: string;
    currency: string;
    displayInCompanyTz: boolean;
    /** Company logo endpoint (with cache-busting version), or null. */
    logoUrl: string | null;
  };
}

/** Standard API error envelope. */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    /** Field-level messages for validation errors: { fieldName: message }. */
    fields?: Record<string, string>;
    requestId?: string;
  };
}
