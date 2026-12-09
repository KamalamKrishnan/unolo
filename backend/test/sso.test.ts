/**
 * Single sign-on (OpenID Connect) against a local mock identity provider: discovery, PKCE/state/nonce,
 * ID-token verification and the workspace boundary.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';
import request from 'supertest';
import { prisma } from '../src/db.js';
import { _testing } from '../src/services/auth/sso.service.js';
import { app, createUser, loginAs, resetDb } from './helpers.js';

let server: Server;
let issuer = '';
let privateKey: CryptoKey;
let jwk: JWK;
/** What the next token response puts in the ID token (set per test). */
let next: { email: string; nonce?: string; aud?: string } = { email: '' };
let lastNonce = '';
let lastTokenRequest: URLSearchParams | null = null;

beforeAll(async () => {
  const kp = await generateKeyPair('RS256');
  privateKey = kp.privateKey as CryptoKey;
  jwk = { ...(await exportJWK(kp.publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', issuer);
    const json = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === '/.well-known/openid-configuration')
      return json(200, { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks` });
    if (url.pathname === '/jwks') return json(200, { keys: [jwk] });
    if (url.pathname === '/token') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      lastTokenRequest = new URLSearchParams(raw);
      const idToken = await new SignJWT({ email: next.email, email_verified: true, nonce: next.nonce ?? lastNonce })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
        .setIssuer(issuer)
        .setAudience(next.aud ?? 'trackora-client')
        .setSubject('idp-user-1')
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);
      return json(200, { access_token: 'x', token_type: 'Bearer', id_token: idToken });
    }
    json(404, {});
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb();
  _testing.discoveryCache.clear();
  _testing.jwksCache.clear();
  next = { email: '' };
});

async function setup() {
  const { company, user, email } = await createUser({ role: 'ADMIN', email: 'admin@acme.test' });
  const admin = await loginAs(email);
  const saved = await admin.put('/api/v1/settings/sso', { enabled: true, issuer, clientId: 'trackora-client', clientSecret: 'super-secret-value', allowedDomains: ['acme.test'] });
  return { company, user, admin, saved };
}

/** Runs /start, captures state + nonce from the provider redirect, then calls /callback like the browser would. */
async function signIn(email: string, opts: { tamperState?: boolean } = {}) {
  const agent = request.agent(app);
  const start = await agent.get(`/api/v1/auth/sso/start?email=${encodeURIComponent(email)}&redirect=/tasks`);
  if (start.status !== 302 || !String(start.headers.location).startsWith(issuer)) return { start, callback: null, agent };
  const auth = new URL(start.headers.location as string);
  lastNonce = auth.searchParams.get('nonce') ?? '';
  const state = opts.tamperState ? 'forged-state' : auth.searchParams.get('state');
  const callback = await agent.get(`/api/v1/auth/sso/callback?code=abc&state=${state}`);
  return { start, callback, agent, auth };
}

describe('single sign-on', () => {
  it('stores the client secret encrypted and never returns it', async () => {
    const { saved, company } = await setup();
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ configured: true, enabled: true, hasClientSecret: true, allowedDomains: ['acme.test'], serverReady: true });
    expect(JSON.stringify(saved.body)).not.toContain('super-secret-value');
    const row = await prisma.companySsoConfig.findUnique({ where: { companyId: company.id } });
    expect(row?.clientSecretEnc).toBeTruthy();
    expect(row?.clientSecretEnc).not.toContain('super-secret-value');
    expect((await request(app).get('/api/v1/auth/sso/status')).body).toEqual({ available: true });
  });

  it('signs an existing user in with PKCE, state and a verified ID token', async () => {
    await setup();
    next.email = 'admin@acme.test';
    const { start, callback, agent, auth } = await signIn('admin@acme.test');
    expect(auth?.searchParams.get('code_challenge_method')).toBe('S256');
    expect(auth?.searchParams.get('client_id')).toBe('trackora-client');
    expect(start.headers['set-cookie']?.toString()).toContain('HttpOnly');
    expect(callback?.status).toBe(302);
    expect(callback?.headers.location).toBe('/tasks');
    expect(lastTokenRequest?.get('code_verifier')).toBeTruthy();
    const me = await agent.get('/api/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('admin@acme.test');
  });

  it('rejects a forged state, a wrong nonce and a wrong audience', async () => {
    await setup();
    next.email = 'admin@acme.test';
    expect((await signIn('admin@acme.test', { tamperState: true })).callback?.headers.location).toBe('/login?sso_error=failed');
    next = { email: 'admin@acme.test', nonce: 'not-the-nonce' };
    expect((await signIn('admin@acme.test')).callback?.headers.location).toBe('/login?sso_error=failed');
    next = { email: 'admin@acme.test', aud: 'someone-else' };
    expect((await signIn('admin@acme.test')).callback?.headers.location).toBe('/login?sso_error=failed');
  });

  it('never signs a user into another workspace, and refuses unknown domains', async () => {
    await setup();
    // A user of a different company whose IdP account happens to be in the allowed domain.
    await createUser({ role: 'ADMIN', email: 'intruder@acme.test' });
    next.email = 'intruder@acme.test';
    expect((await signIn('intruder@acme.test')).callback?.headers.location).toBe('/login?sso_error=no_account');
    next.email = 'admin@other.test';
    expect((await signIn('admin@acme.test')).callback?.headers.location).toBe('/login?sso_error=domain');
    const unknown = await request(app).get('/api/v1/auth/sso/start?email=someone@nowhere.test');
    expect(unknown.headers.location).toBe('/login?sso_error=not_configured');
  });

  it('keeps a domain to one workspace and is unavailable when disabled', async () => {
    const { admin } = await setup();
    const other = await createUser({ role: 'ADMIN', email: 'boss@other.test' });
    const otherAdmin = await loginAs(other.email);
    const clash = await otherAdmin.put('/api/v1/settings/sso', { enabled: false, issuer, clientId: 'c', clientSecret: 's', allowedDomains: ['acme.test'] });
    expect(clash.status).toBe(400);
    expect(clash.body.error.fields.allowedDomains).toContain('acme.test');
    await admin.put('/api/v1/settings/sso', { enabled: false, issuer, clientId: 'trackora-client', allowedDomains: ['acme.test'] });
    expect((await request(app).get('/api/v1/auth/sso/status')).body).toEqual({ available: false });
  });
});
