import type { Request, Response } from 'express';
import type { ChangePasswordInput, ForgotPasswordInput, LoginInput, ResetPasswordInput } from '@fieldops/shared';
import * as auth from '../services/auth.service.js';
import { REFRESH_COOKIE, clearAuthCookies, setAuthCookies } from '../utils/cookies.js';
import { unauthorized } from '../utils/errors.js';

const client = (req: Request): auth.ClientInfo => ({ ip: req.ip, userAgent: req.get('user-agent') ?? undefined });
const refreshCookie = (req: Request) => req.cookies?.[REFRESH_COOKIE] as string | undefined;

export async function login(req: Request, res: Response) {
  const body = req.body as LoginInput;
  const { session, tokens } = await auth.login(body, client(req));
  setAuthCookies(res, tokens);
  res.json(session);
}

export async function refresh(req: Request, res: Response) {
  try {
    const { session, tokens } = await auth.refresh(refreshCookie(req), client(req));
    setAuthCookies(res, tokens);
    res.json(session);
  } catch (e) {
    clearAuthCookies(res);
    throw e;
  }
}

export async function logout(req: Request, res: Response) {
  await auth.logout(refreshCookie(req), client(req), req.auth?.userId);
  clearAuthCookies(res);
  res.status(204).end();
}

export function me(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json(req.auth.session);
}

export async function changePassword(req: Request, res: Response) {
  const body = req.body as ChangePasswordInput;
  if (!req.auth) throw unauthorized();
  const accessToken = await auth.changePassword(req.auth.userId, body, client(req), refreshCookie(req));
  setAuthCookies(res, { accessToken });
  res.status(204).end();
}

export async function forgotPassword(req: Request, res: Response) {
  const body = req.body as ForgotPasswordInput;
  await auth.requestPasswordReset(body.email, client(req));
  res.status(202).json({ message: 'If an account exists for that email, a reset link has been sent.' });
}

export async function resetPassword(req: Request, res: Response) {
  const body = req.body as ResetPasswordInput;
  await auth.resetPassword(body, client(req));
  res.status(204).end();
}
