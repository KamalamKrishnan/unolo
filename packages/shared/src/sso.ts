import { z } from 'zod';

/**
 * Single sign-on (OpenID Connect), configured per workspace in Settings → Single Sign-On.
 * A user signs in with SSO by entering their email: its domain selects the workspace, the workspace's identity
 * provider authenticates them, and they must already have an active login in that workspace.
 */

const domain = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'Use a domain such as example.com');

export const ssoConfigInputSchema = z.object({
  enabled: z.boolean(),
  /** OpenID Connect issuer, e.g. https://login.microsoftonline.com/<tenant>/v2.0 or https://accounts.google.com */
  issuer: z
    .string()
    .trim()
    .url('Enter the issuer URL')
    .max(255)
    .transform((v) => v.replace(/\/+$/, '')),
  clientId: z.string().trim().min(1, 'Client ID is required').max(255),
  /** Write-only. Omit or leave empty to keep the stored secret. */
  clientSecret: z.string().max(2000).optional(),
  allowedDomains: z.array(domain).min(1, 'Add at least one email domain').max(20),
});
export type SsoConfigInput = z.input<typeof ssoConfigInputSchema>;
export type SsoConfigInputParsed = z.output<typeof ssoConfigInputSchema>;

export interface SsoConfigDTO {
  configured: boolean;
  enabled: boolean;
  issuer: string;
  clientId: string;
  /** Whether a client secret is stored (the secret itself is never returned). */
  hasClientSecret: boolean;
  allowedDomains: string[];
  /** Register this exact URL as the redirect / callback URI at the identity provider. */
  redirectUri: string;
  /** False when the server has no SSO_ENCRYPTION_KEY: SSO cannot be saved or used. */
  serverReady: boolean;
  updatedAt: string | null;
}

/** GET /auth/sso/status (public): whether any workspace can use SSO, so the sign-in page can show the option. */
export interface SsoStatusDTO {
  available: boolean;
}

export const ssoStartQuerySchema = z.object({
  email: z.email('Enter your email address').max(254),
  redirect: z.string().max(500).optional(),
});

/** Reasons the callback sends back to /login?sso_error=… (shown as friendly messages). */
export const SSO_ERRORS = ['cancelled', 'failed', 'expired', 'not_configured', 'no_account', 'inactive', 'domain'] as const;
export type SsoError = (typeof SSO_ERRORS)[number];
export const SSO_ERROR_MESSAGES: Record<SsoError, string> = {
  cancelled: 'Single sign-on was cancelled. You can try again or sign in with your password.',
  failed: 'We could not complete single sign-on. Please try again.',
  expired: 'The sign-in attempt expired. Please start again.',
  not_configured: 'Single sign-on is not set up for this email’s workspace. Sign in with your password.',
  no_account: 'Your identity was confirmed, but there is no active account for it in this workspace. Ask your administrator to invite you.',
  inactive: 'Your account is inactive. Contact your administrator.',
  domain: 'The account you signed in with does not belong to this workspace.',
};
