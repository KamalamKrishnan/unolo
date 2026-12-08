import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

/**
 * Prisma 7 connects through the node-postgres driver adapter. DATABASE_URL may still carry the Prisma 6
 * query parameters (`schema`, `connection_limit`, `connect_timeout`, `pool_timeout`): they are turned into
 * pool/adapter options here and removed from the URL, so existing configuration keeps working.
 * Defaults match the Prisma 6 behaviour where the adapter's differ (5 s connect timeout, 5 min idle).
 *
 * TLS: the URL uses Prisma's syntax so the same value also works for `prisma migrate` (prisma.config.ts):
 * `sslmode=require&sslaccept=strict&sslcert=/path/to/ca.pem`. Prisma's `sslcert` is the CA/server certificate
 * used to verify the server, so it becomes pg's `sslrootcert` here (pg's own `sslcert` means a client
 * certificate). pg always verifies the certificate and host name when TLS is on; turning verification off
 * (`sslaccept=accept_invalid_certs`) is refused. Without `sslcert`, Node's CA store plus NODE_EXTRA_CA_CERTS is used.
 */
export function databaseConfig(url = process.env.DATABASE_URL) {
  if (!url) throw new Error('DATABASE_URL is not set');
  const u = new URL(url);
  const take = (key: string) => {
    const v = u.searchParams.get(key);
    u.searchParams.delete(key);
    return v;
  };
  const schema = take('schema') || undefined;
  const limit = Number(take('connection_limit')) || 10;
  const connectTimeoutSec = Number(take('connect_timeout') ?? take('pool_timeout') ?? 5);
  take('pool_timeout');
  if (take('sslaccept') === 'accept_invalid_certs') throw new Error('DATABASE_URL: sslaccept=accept_invalid_certs disables certificate verification; use sslaccept=strict');
  const ca = take('sslcert');
  if (ca) u.searchParams.set('sslrootcert', ca);
  return {
    pool: {
      connectionString: u.toString(),
      max: limit,
      connectionTimeoutMillis: Number.isFinite(connectTimeoutSec) ? connectTimeoutSec * 1000 : 5_000,
      idleTimeoutMillis: 300_000,
    },
    schema,
  };
}

/** A client for the given URL (default DATABASE_URL). The API uses the shared `prisma` below; scripts may create their own. */
export function createPrismaClient(url?: string) {
  const { pool, schema } = databaseConfig(url);
  const adapter = new PrismaPg(pool, {
    ...(schema ? { schema } : {}),
    // A dropped idle connection must not crash the process; the pool reconnects on the next query.
    onPoolError: (err) => console.error(JSON.stringify({ level: 50, msg: 'database pool error', err: err.message })),
  });
  return new PrismaClient({ adapter });
}

export const prisma = createPrismaClient();
