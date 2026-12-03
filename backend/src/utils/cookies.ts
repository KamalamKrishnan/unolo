import type { CookieOptions, Response } from 'express';
import { env } from '../config/env.js';

export const ACCESS_COOKIE = 'fo_at';
export const REFRESH_COOKIE = 'fo_rt';
/** Refresh cookie is only sent to auth endpoints, never to ordinary API calls. */
const REFRESH_PATH = '/api/v1/auth';

const base: CookieOptions = { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'lax' };

export function setAuthCookies(res: Response, tokens: { accessToken: string; refreshToken?: string; refreshExpiresAt?: Date }) {
  res.cookie(ACCESS_COOKIE, tokens.accessToken, { ...base, path: '/api', maxAge: env.ACCESS_TOKEN_TTL_MIN * 60_000 });
  if (tokens.refreshToken && tokens.refreshExpiresAt)
    res.cookie(REFRESH_COOKIE, tokens.refreshToken, { ...base, sameSite: 'strict', path: REFRESH_PATH, expires: tokens.refreshExpiresAt });
}

export function clearAuthCookies(res: Response) {
  res.clearCookie(ACCESS_COOKIE, { ...base, path: '/api' });
  res.clearCookie(REFRESH_COOKIE, { ...base, sameSite: 'strict', path: REFRESH_PATH });
}
