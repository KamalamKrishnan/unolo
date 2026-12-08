/**
 * Prisma CLI configuration (Prisma 7): schema, migrations, seed and the database URL.
 * The CLI no longer reads .env by itself, so a local backend/.env is loaded here. Variables already set in
 * the environment (production, CI, the test runner) take precedence: loadEnvFile never overrides them.
 */
import { defineConfig } from 'prisma/config';

try {
  process.loadEnvFile('.env');
} catch {
  // No .env file: production and CI pass real environment variables.
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx --conditions=source prisma/seed.ts',
  },
  datasource: {
    // `prisma generate` needs no database, so a missing URL only fails commands that connect.
    url: process.env.DATABASE_URL ?? '',
  },
});
