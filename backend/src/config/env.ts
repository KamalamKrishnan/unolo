import { z } from 'zod';

/** All configuration comes from environment variables, validated once at startup. */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().url(),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().min(1).max(120).default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((s) => s.split(',').map((o) => o.trim()).filter(Boolean)),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /** Number of reverse proxies in front of the API (for correct client IPs in rate limiting). */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  MAIL_TRANSPORT: z.enum(['log', '']).default(''),
  APP_URL: z.string().url().default('http://localhost:5173'),
  /** Login attempts allowed per IP per 15 minutes. */
  LOGIN_RATE_LIMIT: z.coerce.number().int().min(1).default(20),
  /** Password-endpoint requests allowed per IP per 15 minutes. */
  SENSITIVE_RATE_LIMIT: z.coerce.number().int().min(1).default(10),
  /** Enables the device simulator (POST /attendance/device/punch, POST /tasks/:id/simulate), a stand-in for the mobile app. Never in production. */
  ENABLE_DEVICE_SIMULATOR: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /**
   * Single sign-on: 32 random bytes, base64 (encrypts each workspace's OIDC client secret at rest).
   * Unset = SSO cannot be configured or used. Generate: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   */
  SSO_ENCRYPTION_KEY: z
    .string()
    .optional()
    .refine((v) => !v || Buffer.from(v, 'base64').length === 32, 'SSO_ENCRYPTION_KEY must be 32 bytes, base64-encoded'),
});

export type Env = z.infer<typeof schema>;

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production') {
    if (!env.COOKIE_SECURE) throw new Error('COOKIE_SECURE must be true in production');
    if (env.MAIL_TRANSPORT === 'log') throw new Error('MAIL_TRANSPORT=log is for development only');
    if (env.ENABLE_DEVICE_SIMULATOR) throw new Error('ENABLE_DEVICE_SIMULATOR is for development only');
    // Defaults point at localhost; production must name its real origins and URL.
    if (!process.env.CORS_ORIGINS || env.CORS_ORIGINS.some((o) => !o.startsWith('https://'))) throw new Error('CORS_ORIGINS must list the https:// origins of the web app in production');
    if (!process.env.APP_URL || !env.APP_URL.startsWith('https://')) throw new Error('APP_URL must be the https:// address of the web app in production');
    if (/replace-with|change-?me|secret/i.test(env.JWT_ACCESS_SECRET)) throw new Error('JWT_ACCESS_SECRET looks like a placeholder; generate a random value');
  }
  return env;
}

export const env = load();
