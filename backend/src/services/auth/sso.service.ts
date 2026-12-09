/**
 * Single sign-on with OpenID Connect (authorization code flow + PKCE), configured per workspace.
 *
 * - The workspace is chosen by the email domain the user types (SsoDomain: one company per domain).
 * - state, nonce and the PKCE verifier travel in a short-lived signed, httpOnly cookie scoped to /api/v1/auth/sso.
 * - The ID token is verified against the provider's JWKS: signature, issuer, audience (client ID), expiry, nonce.
 * - Sign-in succeeds only for an existing, active user of that same workspace whose email domain is allowed
 *   (startVerifiedSession). No accounts are created, and a user of another workspace is refused.
 * Client secrets are AES-256-GCM encrypted with SSO_ENCRYPTION_KEY and never returned or logged.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { SsoConfigDTO, SsoConfigInputParsed, SsoError, SsoStatusDTO } from '@fieldops/shared';
import { prisma } from '../../db.js';
import { env } from '../../config/env.js';
import type { AuthContext } from '../../middleware/auth.js';
import { decryptSecret, encryptSecret } from '../../utils/crypto.js';
import { notConfigured, validationError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { setAuthCookies } from '../../utils/cookies.js';
import { audit, type ClientInfo } from '../audit.js';
import { startVerifiedSession } from '../auth.service.js';

const STATE_COOKIE = 'fo_sso';
const STATE_PATH = '/api/v1/auth/sso';
const STATE_TTL_SEC = 600;
const HTTP_TIMEOUT_MS = 8_000;

export const ssoKey = () => (env.SSO_ENCRYPTION_KEY ? Buffer.from(env.SSO_ENCRYPTION_KEY, 'base64') : null);
export const ssoRedirectUri = () => `${env.APP_URL.replace(/\/+$/, '')}/api/v1/auth/sso/callback`;
/** Separate signing key for the state cookie, derived from the access-token secret. */
const stateSecret = () => createHash('sha256').update(`sso-state:${env.JWT_ACCESS_SECRET}`).digest();
const b64url = (b: Buffer) => b.toString('base64url');
const domainOf = (email: string) => email.trim().toLowerCase().split('@')[1] ?? '';

/* ---------- Provider discovery (cached) ---------- */

interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}
const discoveryCache = new Map<string, { at: number; doc: Discovery }>();
const jwksCache = new Map<string, JWTVerifyGetKey>();

const secureUrl = (u: string) => {
  const url = new URL(u);
  if (url.protocol === 'https:') return true;
  // Plain http only for local identity providers outside production (development and tests).
  return env.NODE_ENV !== 'production' && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
};

export async function discover(issuer: string): Promise<Discovery> {
  const hit = discoveryCache.get(issuer);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.doc;
  if (!secureUrl(issuer)) throw new Error('Issuer must use https');
  const res = await fetch(`${issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Discovery returned HTTP ${res.status}`);
  const doc = (await res.json()) as Partial<Discovery>;
  if (doc.issuer?.replace(/\/+$/, '') !== issuer) throw new Error('The discovery document is for a different issuer');
  for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri'] as const) {
    if (typeof doc[k] !== 'string' || !secureUrl(doc[k])) throw new Error(`Discovery is missing a secure ${k}`);
  }
  const full = doc as Discovery;
  discoveryCache.set(issuer, { at: Date.now(), doc: full });
  return full;
}

const jwksFor = (uri: string) => jwksCache.get(uri) ?? jwksCache.set(uri, createRemoteJWKSet(new URL(uri), { timeoutDuration: HTTP_TIMEOUT_MS })).get(uri)!;

/* ---------- Public status ---------- */

export async function ssoStatus(): Promise<SsoStatusDTO> {
  if (!ssoKey()) return { available: false };
  return { available: (await prisma.companySsoConfig.count({ where: { enabled: true } })) > 0 };
}

/* ---------- Workspace settings ---------- */

export async function getSsoConfig(auth: AuthContext): Promise<SsoConfigDTO> {
  const c = await prisma.companySsoConfig.findUnique({ where: { companyId: auth.companyId } });
  return {
    configured: !!c,
    enabled: c?.enabled ?? false,
    issuer: c?.issuer ?? '',
    clientId: c?.clientId ?? '',
    hasClientSecret: !!c?.clientSecretEnc,
    allowedDomains: c?.allowedDomains ?? [],
    redirectUri: ssoRedirectUri(),
    serverReady: !!ssoKey(),
    updatedAt: c?.updatedAt.toISOString() ?? null,
  };
}

export async function saveSsoConfig(auth: AuthContext, input: SsoConfigInputParsed, client: ClientInfo): Promise<SsoConfigDTO> {
  const key = ssoKey();
  if (!key) throw notConfigured('Single sign-on needs SSO_ENCRYPTION_KEY on the server before it can be configured.');
  const existing = await prisma.companySsoConfig.findUnique({ where: { companyId: auth.companyId } });
  const secret = input.clientSecret?.trim();
  if (!secret && !existing) throw validationError({ clientSecret: 'Client secret is required' });
  const domains = [...new Set(input.allowedDomains)];
  const taken = await prisma.ssoDomain.findMany({ where: { domain: { in: domains }, companyId: { not: auth.companyId } }, select: { domain: true } });
  if (taken.length) throw validationError({ allowedDomains: `Already used by another workspace: ${taken.map((t) => t.domain).join(', ')}` });
  if (!secureUrl(input.issuer)) throw validationError({ issuer: 'The issuer must use https' });
  // Check the provider before saving, so a typo can't switch on a broken sign-in.
  if (input.enabled) {
    try {
      await discover(input.issuer);
    } catch (e) {
      throw validationError({ issuer: `Could not read the provider's OpenID configuration (${(e as Error).message})` });
    }
  }
  await prisma.$transaction(async (tx) => {
    const data = { enabled: input.enabled, issuer: input.issuer, clientId: input.clientId, allowedDomains: domains, updatedById: auth.userId, ...(secret ? { clientSecretEnc: encryptSecret(secret, key) } : {}) };
    await tx.companySsoConfig.upsert({ where: { companyId: auth.companyId }, create: { companyId: auth.companyId, clientSecretEnc: '', ...data }, update: data });
    await tx.ssoDomain.deleteMany({ where: { companyId: auth.companyId } });
    await tx.ssoDomain.createMany({ data: domains.map((domain) => ({ domain, companyId: auth.companyId })) });
  });
  discoveryCache.delete(input.issuer);
  await audit('settings.sso.update', { userId: auth.userId, companyId: auth.companyId, meta: { enabled: input.enabled, issuer: input.issuer, domains, secretChanged: !!secret } }, client);
  return getSsoConfig(auth);
}

/* ---------- Sign-in flow ---------- */

interface StateClaims {
  st: string;
  n: string;
  v: string;
  c: string;
  r: string;
}

const cookieOpts = { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'lax' as const, path: STATE_PATH };
const fail = (res: Response, reason: SsoError) => res.redirect(302, `/login?sso_error=${reason}`);
/** Only same-site paths: "/x", never "//host" or absolute URLs. */
const safePath = (r: string | undefined) => (r && r.startsWith('/') && !r.startsWith('//') && !r.startsWith('/\\') ? r.slice(0, 500) : '/');

async function enabledConfigFor(where: { companyId?: string; email?: string }) {
  const key = ssoKey();
  if (!key) return null;
  let companyId = where.companyId;
  if (!companyId && where.email) companyId = (await prisma.ssoDomain.findUnique({ where: { domain: domainOf(where.email) } }))?.companyId;
  if (!companyId) return null;
  const c = await prisma.companySsoConfig.findUnique({ where: { companyId } });
  return c?.enabled && c.clientSecretEnc ? { ...c, key } : null;
}

/** GET /auth/sso/start?email=&redirect= : redirects the browser to the workspace's identity provider. */
export async function startSso(_req: Request, res: Response, q: { email: string; redirect?: string }) {
  const c = await enabledConfigFor({ email: q.email });
  if (!c) return fail(res, 'not_configured');
  let doc: Discovery;
  try {
    doc = await discover(c.issuer);
  } catch (err) {
    logger.warn({ err: (err as Error).message, companyId: c.companyId }, 'sso discovery failed');
    return fail(res, 'failed');
  }
  const state = b64url(randomBytes(24));
  const nonce = b64url(randomBytes(24));
  const verifier = b64url(randomBytes(32));
  const claims: StateClaims = { st: state, n: nonce, v: verifier, c: c.companyId, r: safePath(q.redirect) };
  res.cookie(STATE_COOKIE, jwt.sign(claims, stateSecret(), { algorithm: 'HS256', expiresIn: STATE_TTL_SEC }), { ...cookieOpts, maxAge: STATE_TTL_SEC * 1000 });
  const url = new URL(doc.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: c.clientId,
    redirect_uri: ssoRedirectUri(),
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: b64url(createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
    login_hint: q.email,
  }).toString();
  res.redirect(302, url.toString());
}

const sameString = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** GET /auth/sso/callback?code=&state= (or ?error=) from the identity provider. */
export async function ssoCallback(req: Request, res: Response) {
  const client: ClientInfo = { ip: req.ip, userAgent: req.get('user-agent') ?? undefined };
  const raw = req.cookies?.[STATE_COOKIE] as string | undefined;
  res.clearCookie(STATE_COOKIE, cookieOpts);
  const q = req.query as Record<string, string | undefined>;
  if (q.error) return fail(res, q.error === 'access_denied' ? 'cancelled' : 'failed');
  if (!raw) return fail(res, 'expired');

  let st: StateClaims;
  try {
    st = jwt.verify(raw, stateSecret(), { algorithms: ['HS256'] }) as StateClaims;
  } catch (e) {
    return fail(res, e instanceof jwt.TokenExpiredError ? 'expired' : 'failed');
  }
  if (typeof q.state !== 'string' || typeof q.code !== 'string' || !sameString(q.state, st.st)) return fail(res, 'failed');

  const c = await enabledConfigFor({ companyId: st.c });
  if (!c) return fail(res, 'not_configured');
  try {
    const doc = await discover(c.issuer);
    const tokenRes = await fetch(doc.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: q.code,
        redirect_uri: ssoRedirectUri(),
        client_id: c.clientId,
        client_secret: decryptSecret(c.clientSecretEnc, c.key),
        code_verifier: st.v,
      }),
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    const body = (await tokenRes.json().catch(() => ({}))) as { id_token?: string };
    if (!tokenRes.ok || typeof body.id_token !== 'string') throw new Error(`Token endpoint returned HTTP ${tokenRes.status}`);

    const { payload } = await jwtVerify(body.id_token, jwksFor(doc.jwks_uri), { issuer: doc.issuer, audience: c.clientId, clockTolerance: 60 });
    if (typeof payload.nonce !== 'string' || !sameString(payload.nonce, st.n)) throw new Error('Nonce mismatch');
    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    if (!email || payload.email_verified === false) {
      await audit('login.sso_failed', { companyId: c.companyId, meta: { reason: 'no_verified_email' } }, client);
      return fail(res, 'failed');
    }
    if (!c.allowedDomains.includes(domainOf(email))) {
      await audit('login.sso_failed', { companyId: c.companyId, meta: { reason: 'domain' } }, client);
      return fail(res, 'domain');
    }
    const result = await startVerifiedSession(email, c.companyId, client);
    if (!result.ok) return fail(res, result.reason);
    setAuthCookies(res, result.tokens);
    return res.redirect(302, st.r);
  } catch (err) {
    logger.warn({ err: (err as Error).message, companyId: c.companyId }, 'sso callback failed');
    await audit('login.sso_failed', { companyId: c.companyId, meta: { reason: 'verification' } }, client);
    return fail(res, 'failed');
  }
}

export const _testing = { discoveryCache, jwksCache };
