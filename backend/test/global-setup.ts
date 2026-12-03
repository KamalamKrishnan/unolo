import { execSync } from 'node:child_process';

/** Applies migrations to the dedicated test database before any test runs. */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://fieldops:fieldops_local_only@127.0.0.1:5432/fieldops_test?schema=public';
  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: { ...process.env, DATABASE_URL: url } });
}
