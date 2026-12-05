import { defineConfig, devices } from '@playwright/test';

/** E2E runs against its own API instance and database so it never touches development data. */
const API_PORT = 4100;
const WEB_PORT = 4173;
export const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'E2e-Local-Pass-2026';

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: true,
  // One local worker: parallel browsers overload an 8 GB machine and cause timeouts. CI can raise it.
  workers: process.env.CI ? 2 : 1,
  timeout: 60_000,
  // Assertions wait up to 15s: sign-in (scrypt) plus first page load can exceed 5s on a loaded machine.
  expect: { timeout: 15_000 },
  // One retry absorbs navigation timeouts when the machine is CPU-starved; real failures still fail twice.
  retries: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
    navigationTimeout: 45_000,
    storageState: 'e2e/.auth/admin.json',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'tablet', use: { ...devices['Desktop Chrome'], viewport: { width: 820, height: 1180 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'npm run e2e:server -w backend',
      url: `http://127.0.0.1:${API_PORT}/api/v1/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      // Show the API's warnings and errors in the test output (request logs stay quiet), so a 500 can be diagnosed.
      stdout: 'pipe',
      env: {
        NODE_ENV: 'test',
        LOG_LEVEL: 'warn',
        PORT: String(API_PORT),
        DATABASE_URL: process.env.E2E_DATABASE_URL ?? 'postgresql://fieldops:fieldops_local_only@127.0.0.1:5432/fieldops_e2e?schema=public',
        JWT_ACCESS_SECRET: 'e2e-only-secret-not-used-anywhere-else-0123456789',
        // Long access tokens: parallel tests share one stored session, and a mid-run refresh would rotate it.
        ACCESS_TOKEN_TTL_MIN: '60',
        CORS_ORIGINS: `http://localhost:${WEB_PORT}`,
        LOGIN_RATE_LIMIT: '1000',
        ENABLE_DEVICE_SIMULATOR: 'true',
        SENSITIVE_RATE_LIMIT: '1000',
        MAIL_TRANSPORT: 'log',
        SEED_PASSWORD: E2E_PASSWORD,
      },
    },
    {
      // Tests run against the production build (fast, and what users actually get).
      command: `npm run build -w frontend && npm run preview -w frontend -- --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 420_000, // includes a production build, slow on low-memory machines
      env: { VITE_API_PROXY: `http://127.0.0.1:${API_PORT}` },
    },
  ],
});
