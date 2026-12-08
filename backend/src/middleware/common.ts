import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { ZodError, type ZodType } from 'zod';
import { Prisma } from '../generated/prisma/client.js';
import type { ApiErrorBody } from '@fieldops/shared';
import { env } from '../config/env.js';
import { AppError, forbidden, notFound, validationError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

export function requestId(req: Request, res: Response, next: NextFunction) {
  const incoming = req.headers['x-request-id'];
  req.id = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
}

/**
 * CSRF defence for cookie auth: state-changing requests from a browser must come from an
 * allowed origin. Combined with SameSite cookies and JSON-only bodies.
 */
export function originCheck(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin && !env.CORS_ORIGINS.includes(origin)) throw forbidden('Request origin is not allowed.');
  next();
}

/** Mutating requests must send JSON (HTML forms cannot, which blocks form-based CSRF). */
export function requireJson(req: Request, _res: Response, next: NextFunction) {
  // Body-less POSTs (logout, refresh) send Content-Length: 0 and no type; only real bodies must be JSON.
  const hasBody = Number(req.headers['content-length'] ?? 0) > 0 || req.headers['transfer-encoding'] !== undefined;
  if (['POST', 'PUT', 'PATCH'].includes(req.method) && hasBody && !req.is('application/json')) {
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Requests must use Content-Type: application/json.');
  }
  next();
}

function zodFields(err: ZodError) {
  const fields: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.join('.') || '_';
    fields[key] ??= issue.message;
  }
  return fields;
}

/** Validates and replaces req.body with the parsed (trimmed, typed) value. */
export const validateBody =
  <T>(schema: ZodType<T>) =>
  (req: Request, _res: Response, next: NextFunction) => {
    const r = schema.safeParse(req.body ?? {});
    if (!r.success) throw validationError(zodFields(r.error));
    req.body = r.data;
    next();
  };

/** Validates the query string; the parsed value is available via parsedQuery(res). */
export const validateQuery =
  <T>(schema: ZodType<T>) =>
  (req: Request, res: Response, next: NextFunction) => {
    const r = schema.safeParse(req.query ?? {});
    if (!r.success) throw validationError(zodFields(r.error));
    res.locals.query = r.data;
    next();
  };
export const parsedQuery = <T>(res: Response) => res.locals.query as T;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Route params named :id must be UUIDs (otherwise 404, never a database error). */
export function idParam(req: Request): string {
  const id = req.params.id;
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw notFound();
  return id;
}

const limiterMessage = (message: string): ApiErrorBody => ({ error: { code: 'TOO_MANY_REQUESTS', message } });

export const loginLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: env.LOGIN_RATE_LIMIT,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: limiterMessage('Too many sign-in attempts from this network. Try again in a few minutes.'),
});

export const sensitiveLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: env.SENSITIVE_RATE_LIMIT,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: limiterMessage('Too many requests. Try again in a few minutes.'),
});

/** File uploads and CSV imports: large bodies, so a tighter per-IP budget than the general API. */
export const uploadLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: limiterMessage('Too many uploads from this network. Try again in a few minutes.'),
});

export const apiLimiter = rateLimit({
  windowMs: 60_000,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: limiterMessage('Too many requests. Slow down and try again shortly.'),
});

export function notFoundHandler(req: Request) {
  throw notFound(`No API route for ${req.method} ${req.originalUrl.split('?')[0]}.`);
}

/** Single place that turns errors into responses. Internal details are logged, never returned. */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  let status = 500;
  let body: ApiErrorBody = { error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on our side. Please try again.', requestId: String(req.id) } };

  if (err instanceof AppError) {
    status = err.status;
    body = { error: { code: err.code, message: err.message, fields: err.fields, requestId: String(req.id) } };
  } else if (err instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2003', 'P2025'].includes(err.code)) {
    // Database constraint hit that a service didn't pre-check (e.g. a race between two requests).
    // Prisma 6 put the constraint in meta.target; with Prisma 7 driver adapters it is inside
    // meta.driverAdapterError (constraint fields or index name), so fall back to the whole meta.
    const meta = err.meta as { target?: unknown } | undefined;
    const target = meta?.target !== undefined ? String(meta.target) : JSON.stringify(meta ?? {});
    status = err.code === 'P2025' ? 404 : 409;
    const field = /email/i.test(target) ? 'email' : /internalId/i.test(target) ? 'internalId' : /name/i.test(target) ? 'name' : undefined;
    body = {
      error: {
        code: err.code === 'P2025' ? 'NOT_FOUND' : 'CONFLICT',
        message: err.code === 'P2002' ? 'This value is already in use.' : err.code === 'P2003' ? 'A related record does not exist or is still in use.' : 'Not found.',
        fields: field ? { [field]: 'This value is already in use.' } : undefined,
        requestId: String(req.id),
      },
    };
  } else if (err instanceof ZodError) {
    status = 400;
    body = { error: { code: 'VALIDATION_ERROR', message: 'Some fields are invalid.', fields: zodFields(err), requestId: String(req.id) } };
  } else if (typeof err === 'object' && err && 'type' in err && (err as { type: string }).type === 'entity.parse.failed') {
    status = 400;
    body = { error: { code: 'BAD_JSON', message: 'The request body is not valid JSON.', requestId: String(req.id) } };
  } else if (typeof err === 'object' && err && 'type' in err && (err as { type: string }).type === 'entity.too.large') {
    status = 413;
    body = { error: { code: 'PAYLOAD_TOO_LARGE', message: 'The request body is too large.', requestId: String(req.id) } };
  }

  // Unexpected failures get a stack trace; deliberate AppErrors (incl. 503 NOT_CONFIGURED) are logged as warnings.
  if (status >= 500 && !(err instanceof AppError)) logger.error({ err, reqId: req.id, method: req.method, path: req.path }, 'unhandled error');
  else if (status !== 401 && status !== 404) logger.warn({ reqId: req.id, code: body.error.code, path: req.path }, body.error.message);

  if (!body.error.fields) delete body.error.fields;
  res.status(status).json(body);
}
