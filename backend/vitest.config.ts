import { defineConfig } from 'vitest/config';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://fieldops:fieldops_local_only@127.0.0.1:5432/fieldops_test?schema=public';

export default defineConfig({
  resolve: { conditions: ['source'] },
  test: {
    environment: 'node',
    globalSetup: ['./test/global-setup.ts'],
    // One DB, so test files run one at a time.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DB,
      JWT_ACCESS_SECRET: 'test-secret-that-is-long-enough-for-hs256-signing',
      CORS_ORIGINS: 'http://localhost:5173',
      MAIL_TRANSPORT: 'log',
      // Test-only key (32 zero bytes); production uses its own random SSO_ENCRYPTION_KEY.
      SSO_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
      LOGIN_RATE_LIMIT: '1000',
      ENABLE_DEVICE_SIMULATOR: 'true',
    },
  },
});
