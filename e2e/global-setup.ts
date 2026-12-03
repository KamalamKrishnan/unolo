import { request, type FullConfig } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { E2E_PASSWORD } from '../playwright.config';

export const USERS = {
  admin: 'admin@example.com',
  mp: 'field.rep@example.com',
} as const;

/** Signs in once per role and stores the cookies, so tests start authenticated. */
export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]!.use.baseURL!;
  mkdirSync('e2e/.auth', { recursive: true });
  for (const [key, email] of Object.entries(USERS)) {
    const ctx = await request.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL } });
    const res = await ctx.post('/api/v1/auth/login', { data: { email, password: E2E_PASSWORD } });
    if (!res.ok()) throw new Error(`E2E login for ${email} failed: ${res.status()} ${await res.text()}`);
    await ctx.storageState({ path: `e2e/.auth/${key}.json` });
    await ctx.dispose();
  }
}
