import { pino } from 'pino';
import { env } from '../config/env.js';

/** Structured JSON logs. Secrets are redacted wherever they could appear. */
export const logger = pino({
  level: process.env.VITEST ? 'silent' : env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      '*.password',
      '*.currentPassword',
      '*.newPassword',
      '*.token',
      '*.passwordHash',
    ],
    censor: '[redacted]',
  },
  transport: env.NODE_ENV === 'development' && !process.env.VITEST ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } } : undefined,
});
