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

/**
 * The migration engine skips certificate verification unless told `sslaccept=strict`. Whenever TLS is
 * requested, require verification (and refuse an explicit opt-out), so migrations are as strict as the API.
 * A private CA is given as `sslcert=/path/to/ca.pem` (see docs/DEPLOYMENT.md, "PostgreSQL TLS").
 */
function migrationUrl(raw: string | undefined) {
  if (!raw) return '';
  const u = new URL(raw);
  const mode = u.searchParams.get('sslmode');
  const accept = u.searchParams.get('sslaccept');
  if (accept === 'accept_invalid_certs') throw new Error('DATABASE_URL: sslaccept=accept_invalid_certs disables certificate verification; use sslaccept=strict');
  if (mode && mode !== 'disable' && mode !== 'prefer' && !accept) u.searchParams.set('sslaccept', 'strict');
  return u.toString();
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx --conditions=source prisma/seed.ts',
  },
  datasource: {
    // `prisma generate` needs no database, so a missing URL only fails commands that connect.
    url: migrationUrl(process.env.DATABASE_URL),
  },
});
