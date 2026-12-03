import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import express from 'express';
import { prisma } from '../src/db.js';
import { requireAuth, requirePermission } from '../src/middleware/auth.js';
import { errorHandler } from '../src/middleware/common.js';
import { MAX_FAILED_LOGINS } from '../src/services/auth.service.js';
import { sha256 } from '../src/utils/crypto.js';
import { PASSWORD, app, browser, cookieValue, createUser, loginAs, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe('health', () => {
  it('reports database status', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'ok' });
  });
});

describe('POST /auth/login', () => {
  it('signs in case-insensitively, sets httpOnly cookies, returns session without secrets', async () => {
    const { email } = await createUser({ email: 'Mixed.Case@example.com' });
    const res = await browser().post('/api/v1/auth/login', { email: email.toUpperCase(), password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(email);
    expect(res.body.user.permissions).toContain('settings:view');
    expect(res.body.company.enabledModules.length).toBeGreaterThan(0);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|tokenHash/);
    const cookies = res.headers['set-cookie'] as unknown as string[];
    expect(cookies.find((c) => c.startsWith('fo_at='))).toMatch(/HttpOnly/);
    expect(cookies.find((c) => c.startsWith('fo_rt='))).toMatch(/HttpOnly.*SameSite=Strict|SameSite=Strict.*HttpOnly/);
    expect(cookies.find((c) => c.startsWith('fo_rt='))).toMatch(/Path=\/api\/v1\/auth/);
  });

  it('rejects wrong password and unknown email with the same message', async () => {
    const { email } = await createUser();
    const a = await browser().post('/api/v1/auth/login', { email, password: 'wrong-password1' });
    const b = await browser().post('/api/v1/auth/login', { email: 'nobody@example.com', password: 'wrong-password1' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it('validates input with field messages', async () => {
    const res = await browser().post('/api/v1/auth/login', { email: 'not-an-email' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.fields).toEqual({ email: 'Enter a valid email address', password: 'Password is required' });
  });

  it('locks the account after repeated failures', async () => {
    const { email } = await createUser();
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) await browser().post('/api/v1/auth/login', { email, password: 'wrong-password1' });
    const res = await browser().post('/api/v1/auth/login', { email, password: PASSWORD });
    expect(res.status).toBe(423);
    expect(res.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('refuses inactive users', async () => {
    const { email } = await createUser({ active: false });
    const res = await browser().post('/api/v1/auth/login', { email, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_INACTIVE');
  });

  it('records audit events', async () => {
    const { email, user } = await createUser();
    await browser().post('/api/v1/auth/login', { email, password: 'wrong-password1' });
    await browser().post('/api/v1/auth/login', { email, password: PASSWORD });
    const actions = (await prisma.auditLog.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'asc' } })).map((a) => a.action);
    expect(actions).toEqual(['login.failed', 'login.success']);
  });
});

describe('session lifecycle', () => {
  it('GET /auth/me requires a session', async () => {
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
    const { email } = await createUser();
    const b = await loginAs(email);
    const me = await b.get('/api/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(email);
  });

  it('rejects a tampered access token', async () => {
    const res = await request(app).get('/api/v1/auth/me').set('Authorization', 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.bad');
    expect(res.status).toBe(401);
  });

  it('rotates refresh tokens and detects reuse of an old one', async () => {
    const { email } = await createUser();
    const b = browser();
    const login = await b.post('/api/v1/auth/login', { email, password: PASSWORD });
    const firstRt = cookieValue(login.headers['set-cookie'], 'fo_rt')!;

    const r1 = await b.post('/api/v1/auth/refresh');
    expect(r1.status).toBe(200);
    const secondRt = cookieValue(r1.headers['set-cookie'], 'fo_rt')!;
    expect(secondRt).not.toBe(firstRt);

    // Attacker replays the first (rotated) token → whole family revoked.
    const replay = await request(app).post('/api/v1/auth/refresh').set('Cookie', `fo_rt=${firstRt}`);
    expect(replay.status).toBe(401);
    const legit = await request(app).post('/api/v1/auth/refresh').set('Cookie', `fo_rt=${secondRt}`);
    expect(legit.status).toBe(401);
  });

  it('logout revokes the refresh token and clears cookies', async () => {
    const { email } = await createUser();
    const b = browser();
    const login = await b.post('/api/v1/auth/login', { email, password: PASSWORD });
    const rt = cookieValue(login.headers['set-cookie'], 'fo_rt')!;
    const out = await b.post('/api/v1/auth/logout');
    expect(out.status).toBe(204);
    expect((out.headers['set-cookie'] as unknown as string[]).some((c) => c.startsWith('fo_at=;'))).toBe(true);
    const row = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(rt) } });
    expect(row?.revokedAt).not.toBeNull();
    expect((await request(app).post('/api/v1/auth/refresh').set('Cookie', `fo_rt=${rt}`)).status).toBe(401);
  });

  it('deactivating a user ends their access immediately', async () => {
    const { email, user } = await createUser();
    const b = await loginAs(email);
    await prisma.user.update({ where: { id: user.id }, data: { active: false } });
    expect((await b.get('/api/v1/auth/me')).status).toBe(401);
  });
});

describe('passwords', () => {
  it('changes password, keeps this session, signs out other sessions', async () => {
    const { email } = await createUser();
    const here = await loginAs(email);
    const elsewhere = await loginAs(email);

    const bad = await here.post('/api/v1/auth/change-password', { currentPassword: 'nope-nope-1', newPassword: 'Another-pass-99' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.fields.currentPassword).toBeDefined();

    const weak = await here.post('/api/v1/auth/change-password', { currentPassword: PASSWORD, newPassword: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.fields.newPassword).toBeDefined();

    // Ensure the new token's iat is in a later second than the old one.
    await new Promise((r) => setTimeout(r, 1100));
    const ok = await here.post('/api/v1/auth/change-password', { currentPassword: PASSWORD, newPassword: 'Another-pass-99' });
    expect(ok.status).toBe(204);
    expect((await here.get('/api/v1/auth/me')).status).toBe(200);
    expect((await elsewhere.get('/api/v1/auth/me')).status).toBe(401);
    expect((await elsewhere.post('/api/v1/auth/refresh')).status).toBe(401);
    expect((await browser().post('/api/v1/auth/login', { email, password: 'Another-pass-99' })).status).toBe(200);
  });

  it('reset flow: request, use once, expire sessions', async () => {
    const { email, user } = await createUser();
    const other = await loginAs(email);
    const req = await browser().post('/api/v1/auth/forgot-password', { email });
    expect(req.status).toBe(202);
    const unknown = await browser().post('/api/v1/auth/forgot-password', { email: 'ghost@example.com' });
    expect(unknown.status).toBe(202);
    expect(unknown.body).toEqual(req.body);

    // The raw token is only in the log; plant a known one to exercise the endpoint.
    const token = 'known-reset-token-for-tests-0123456789';
    await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 60_000) } });
    const reset = await browser().post('/api/v1/auth/reset-password', { token, newPassword: 'Brand-new-pass-7' });
    expect(reset.status).toBe(204);
    expect((await browser().post('/api/v1/auth/reset-password', { token, newPassword: 'Brand-new-pass-8' })).status).toBe(400);
    expect((await other.post('/api/v1/auth/refresh')).status).toBe(401);
    expect((await browser().post('/api/v1/auth/login', { email, password: 'Brand-new-pass-7' })).status).toBe(200);
  });
});

describe('request hardening', () => {
  it('rejects state-changing requests from foreign origins', async () => {
    const res = await request(app).post('/api/v1/auth/logout').set('Origin', 'https://evil.example');
    expect(res.status).toBe(403);
  });

  it('rejects non-JSON bodies (form CSRF)', async () => {
    const res = await request(app).post('/api/v1/auth/login').set('Origin', 'http://localhost:5173').type('form').send('email=a&password=b');
    expect(res.status).toBe(415);
  });

  it('returns JSON errors for bad JSON and unknown routes', async () => {
    const bad = await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{"email":');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('BAD_JSON');
    const nf = await request(app).get('/api/v1/nope');
    expect(nf.status).toBe(404);
    expect(nf.body.error.message).toContain('/api/v1/nope');
  });

  it('sets security headers and a request id', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-request-id']).toBeTruthy();
  });
});

describe('requirePermission', () => {
  const guarded = express();
  guarded.use(express.json());
  guarded.use(async (req, _res, next) => {
    // Reuse the real auth middleware with a bearer token.
    await requireAuth(req, _res, next);
  });
  guarded.get('/settings', requirePermission('settings:view'), (_req, res) => void res.json({ ok: true }));
  guarded.get('/tasks', requirePermission('tasks:view'), (_req, res) => void res.json({ ok: true }));
  guarded.use(errorHandler);

  async function bearerFor(role: 'ADMIN' | 'MARKETING_PERSON', modules?: string[]) {
    const { email } = await createUser({ role, modules });
    const res = await browser().post('/api/v1/auth/login', { email, password: PASSWORD });
    return `Bearer ${cookieValue(res.headers['set-cookie'], 'fo_at')}`;
  }

  it('admin passes, marketing person is forbidden from settings but allowed tasks', async () => {
    const admin = await bearerFor('ADMIN');
    expect((await request(guarded).get('/settings').set('Authorization', admin)).status).toBe(200);
    const mp = await bearerFor('MARKETING_PERSON');
    expect((await request(guarded).get('/settings').set('Authorization', mp)).status).toBe(403);
    expect((await request(guarded).get('/tasks').set('Authorization', mp)).status).toBe(200);
  });

  it('disabled modules are forbidden even with the permission', async () => {
    const admin = await bearerFor('ADMIN', ['dashboard', 'settings']);
    expect((await request(guarded).get('/tasks').set('Authorization', admin)).status).toBe(403);
  });
});
