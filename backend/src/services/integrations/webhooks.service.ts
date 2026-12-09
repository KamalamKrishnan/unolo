/**
 * Settings → Integrations → Webhooks: signed HTTP POSTs to a customer's endpoint when a subscribed
 * event happens. Each delivery is an IntegrationLog row: retried with back-off up to WEBHOOK_MAX_ATTEMPTS,
 * and replayable from the log.
 *
 * Signing: `X-FieldOps-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" keyed by the secret>`.
 * The secret is kept in the database (it is needed to sign) and shown to the admin only on create and rotate.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  INTEGRATION_CATALOG,
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_TIMEOUT_MS,
  type AppEvent,
  type IntegrationDTO,
  type IntegrationLogDTO,
  type IntegrationLogQuery,
  type IntegrationLogStatus,
  type Paginated,
  type WebhookDTO,
  type WebhookWithSecretDTO,
} from '@fieldops/shared';
import type { z } from 'zod';
import type { webhookInputSchema } from '@fieldops/shared';
import { env } from '../../config/env.js';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, notFound } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';

type WebhookInput = z.output<typeof webhookInputSchema>;

/* ------------------------------------------------------------------ */
/* Integrations catalogue                                              */
/* ------------------------------------------------------------------ */

/** No connector ships with provider credentials, so each reports "not configured" truthfully. */
export function listIntegrations(): IntegrationDTO[] {
  return INTEGRATION_CATALOG.map((i) => ({ ...i, status: 'not_configured', reason: 'No provider is configured on this server. Use webhooks to send events to your own system.' }));
}

/* ------------------------------------------------------------------ */
/* Destination checks (SSRF)                                           */
/* ------------------------------------------------------------------ */

function privateAddress(ip: string) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return privateAddress(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

/**
 * In production a destination must be https and resolve only to public addresses. Elsewhere http and
 * local addresses are allowed so a developer can point a webhook at a local receiver.
 */
export async function checkDestination(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw badRequest('Enter a full URL.', { url: 'Enter a full URL' });
  }
  if (url.username || url.password) throw badRequest('Do not put credentials in the URL.', { url: 'Remove the credentials from the URL' });
  if (env.NODE_ENV !== 'production') return url;
  if (url.protocol !== 'https:') throw badRequest('Webhook URLs must use https.', { url: 'Use an https URL' });
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addresses.length) throw badRequest('This host name could not be resolved.', { url: 'Host name not found' });
  if (addresses.some(privateAddress)) throw badRequest('Webhook URLs must point to a public address.', { url: 'Private and local addresses are not allowed' });
  return url;
}

/* ------------------------------------------------------------------ */
/* Webhook CRUD                                                        */
/* ------------------------------------------------------------------ */

const newSecret = () => `whsec_${randomBytes(24).toString('base64url')}`;

const webhookInclude = {
  logs: { orderBy: { occurredAt: 'desc' }, take: 1, select: { status: true, lastAttemptAt: true, occurredAt: true } },
} satisfies Prisma.WebhookInclude;
type WebhookRow = Prisma.WebhookGetPayload<{ include: typeof webhookInclude }>;

async function creatorNames(ids: (string | null)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  const users = list.length ? await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } }) : [];
  return new Map(users.map((u) => [u.id, u.name]));
}

function webhookDTO(w: WebhookRow, names: Map<string, string>): WebhookDTO {
  const last = w.logs[0];
  return {
    id: w.id,
    name: w.name,
    url: w.url,
    events: w.events as AppEvent[],
    active: w.active,
    secretHint: w.secret.slice(-4),
    lastDelivery: last ? { status: last.status as IntegrationLogStatus, at: (last.lastAttemptAt ?? last.occurredAt).toISOString() } : null,
    createdBy: w.createdById ? (names.get(w.createdById) ?? null) : null,
    createdAt: w.createdAt.toISOString(),
    updatedAt: w.updatedAt.toISOString(),
  };
}

export async function listWebhooks(companyId: string): Promise<WebhookDTO[]> {
  const rows = await prisma.webhook.findMany({ where: { companyId, deletedAt: null }, orderBy: { createdAt: 'asc' }, include: webhookInclude });
  const names = await creatorNames(rows.map((r) => r.createdById));
  return rows.map((r) => webhookDTO(r, names));
}

async function findWebhook(companyId: string, id: string) {
  const w = await prisma.webhook.findFirst({ where: { id, companyId, deletedAt: null }, include: webhookInclude });
  if (!w) throw notFound('Webhook not found.');
  return w;
}

export const MAX_WEBHOOKS = 20;

export async function createWebhook(auth: AuthContext, input: WebhookInput): Promise<WebhookWithSecretDTO> {
  await checkDestination(input.url);
  if ((await prisma.webhook.count({ where: { companyId: auth.companyId, deletedAt: null } })) >= MAX_WEBHOOKS) throw badRequest(`A workspace can have at most ${MAX_WEBHOOKS} webhooks.`);
  const secret = newSecret();
  const w = await prisma.webhook.create({
    data: { companyId: auth.companyId, name: input.name, url: input.url, events: [...new Set(input.events)], active: input.active, secret, createdById: auth.apiKeyId ? null : auth.userId },
    include: webhookInclude,
  });
  return { ...webhookDTO(w, await creatorNames([w.createdById])), secret };
}

export async function updateWebhook(auth: AuthContext, id: string, input: WebhookInput): Promise<WebhookDTO> {
  await findWebhook(auth.companyId, id);
  await checkDestination(input.url);
  const w = await prisma.webhook.update({ where: { id }, data: { name: input.name, url: input.url, events: [...new Set(input.events)], active: input.active }, include: webhookInclude });
  return webhookDTO(w, await creatorNames([w.createdById]));
}

export async function rotateSecret(auth: AuthContext, id: string): Promise<WebhookWithSecretDTO> {
  await findWebhook(auth.companyId, id);
  const secret = newSecret();
  const w = await prisma.webhook.update({ where: { id }, data: { secret }, include: webhookInclude });
  return { ...webhookDTO(w, await creatorNames([w.createdById])), secret };
}

/** Soft delete; pending deliveries to it stop. Its log rows stay. */
export async function deleteWebhook(auth: AuthContext, id: string) {
  const w = await findWebhook(auth.companyId, id);
  await prisma.$transaction([
    prisma.webhook.update({ where: { id }, data: { deletedAt: new Date(), active: false } }),
    prisma.integrationLog.updateMany({ where: { webhookId: id, status: 'pending' }, data: { status: 'failed', error: 'Webhook deleted', nextAttemptAt: null } }),
  ]);
  return { id: w.id, name: w.name };
}

/* ------------------------------------------------------------------ */
/* Deliveries                                                          */
/* ------------------------------------------------------------------ */

export interface EventEnvelope {
  event: AppEvent;
  entity: { name: string; id: string };
  data: Record<string, unknown>;
}

const payloadFor = (eventId: string, event: string, occurredAt: Date, data: unknown) => ({ id: eventId, event, occurredAt: occurredAt.toISOString(), data });

/** Queues one delivery per active webhook subscribed to the event, then tries each once straight away. */
export async function enqueueWebhooks(companyId: string, e: EventEnvelope) {
  const hooks = await prisma.webhook.findMany({ where: { companyId, active: true, deletedAt: null, events: { has: e.event } }, select: { id: true, name: true } });
  if (!hooks.length) return 0;
  const now = new Date();
  const eventId = randomUUID();
  const ids: string[] = [];
  for (const h of hooks) {
    const row = await prisma.integrationLog.create({
      data: {
        companyId,
        webhookId: h.id,
        eventId,
        event: e.event,
        integration: h.name,
        entityName: e.entity.name,
        entityId: e.entity.id,
        payload: payloadFor(eventId, e.event, now, { [e.entity.name]: { id: e.entity.id, ...e.data } }) as Prisma.InputJsonValue,
        occurredAt: now,
        nextAttemptAt: now,
      },
      select: { id: true },
    });
    ids.push(row.id);
  }
  for (const id of ids) void attemptDelivery(id).catch((err) => logger.error({ err, id }, 'webhook delivery failed'));
  return ids.length;
}

/** Back-off after attempt n (1-based): 30 s, 2 min, 8 min, 32 min. */
export const retryDelayMs = (attempt: number) => 30_000 * 4 ** (attempt - 1);

export function sign(secret: string, timestamp: number, body: string) {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

/**
 * Makes one attempt for a pending delivery that is due. The row is claimed first (its next attempt is
 * pushed out), so the immediate attempt and the dispatcher never send the same delivery twice.
 */
export async function attemptDelivery(id: string, now = new Date()) {
  const claimed = await prisma.integrationLog.updateMany({
    where: { id, status: 'pending', nextAttemptAt: { lte: now } },
    data: { nextAttemptAt: new Date(now.getTime() + WEBHOOK_TIMEOUT_MS + 60_000) },
  });
  if (!claimed.count) return null;
  const log = await prisma.integrationLog.findUniqueOrThrow({ where: { id }, include: { webhook: { select: { url: true, secret: true, active: true, deletedAt: true } } } });
  const attempts = log.attempts + 1;
  const hook = log.webhook;
  let ok = false;
  let responseStatus: number | null = null;
  let error: string | null = null;
  if (!hook || hook.deletedAt) error = 'Webhook deleted';
  else if (!hook.active && log.event !== 'webhook.test') error = 'Webhook is turned off';
  else {
    try {
      await checkDestination(hook.url);
      const body = JSON.stringify(log.payload);
      const t = Math.floor(Date.now() / 1000);
      const res = await fetch(hook.url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
        headers: {
          'content-type': 'application/json',
          'user-agent': 'FieldOps-Webhooks/1.0',
          'x-fieldops-event': log.event,
          'x-fieldops-delivery': log.eventId,
          'x-fieldops-signature': `t=${t},v1=${sign(hook.secret, t, body)}`,
        },
        body,
      });
      responseStatus = res.status;
      ok = res.status >= 200 && res.status < 300;
      if (!ok) error = `Endpoint answered HTTP ${res.status}`;
      await res.body?.cancel().catch(() => undefined);
    } catch (err) {
      const e = err as Error & { fields?: Record<string, string> };
      error = e.name === 'TimeoutError' ? `No answer within ${WEBHOOK_TIMEOUT_MS / 1000} s` : (e.fields?.url ?? e.message ?? 'Request failed');
    }
  }
  // A deleted or switched-off webhook is final; everything else retries until the attempts run out.
  const final = ok || attempts >= WEBHOOK_MAX_ATTEMPTS || error === 'Webhook deleted' || error === 'Webhook is turned off' || log.event === 'webhook.test';
  return prisma.integrationLog.update({
    where: { id },
    data: {
      attempts,
      responseStatus,
      error: ok ? null : error?.slice(0, 500),
      status: ok ? 'succeeded' : final ? 'failed' : 'pending',
      lastAttemptAt: new Date(),
      nextAttemptAt: final ? null : new Date(Date.now() + retryDelayMs(attempts)),
    },
  });
}

/** Retries due deliveries. Runs on an interval in the API process. */
export async function dispatchDue(now = new Date(), limit = 50) {
  const due = await prisma.integrationLog.findMany({ where: { status: 'pending', nextAttemptAt: { lte: now } }, orderBy: { nextAttemptAt: 'asc' }, take: limit, select: { id: true } });
  for (const d of due) await attemptDelivery(d.id, now).catch((err) => logger.error({ err, id: d.id }, 'webhook delivery failed'));
  return due.length;
}

let timer: NodeJS.Timeout | null = null;
export function startWebhookDispatcher(intervalMs = 30_000) {
  if (timer) return;
  timer = setInterval(() => void dispatchDue().catch((err) => logger.error({ err }, 'webhook dispatcher failed')), intervalMs);
  timer.unref();
}
export function stopWebhookDispatcher() {
  if (timer) clearInterval(timer);
  timer = null;
}

/** Sends a "webhook.test" ping now (even to a webhook that is switched off) and returns the result. */
export async function testWebhook(auth: AuthContext, id: string): Promise<IntegrationLogDTO> {
  const w = await findWebhook(auth.companyId, id);
  const now = new Date();
  const eventId = randomUUID();
  const row = await prisma.integrationLog.create({
    data: {
      companyId: auth.companyId,
      webhookId: w.id,
      eventId,
      event: 'webhook.test',
      integration: w.name,
      entityName: 'webhook',
      entityId: w.id,
      payload: payloadFor(eventId, "webhook.test", now, { webhook: { id: w.id, name: w.name }, message: "Test delivery from Trackora." }) as Prisma.InputJsonValue,
      occurredAt: now,
      nextAttemptAt: now,
    },
  });
  const done = (await attemptDelivery(row.id, now)) ?? row;
  return logDTO({ ...done, webhook: { deletedAt: null } });
}

/* ------------------------------------------------------------------ */
/* Logs                                                                */
/* ------------------------------------------------------------------ */

type LogRow = Prisma.IntegrationLogGetPayload<object> & { webhook: { deletedAt: Date | null } | null };

function logDTO(l: LogRow): IntegrationLogDTO {
  return {
    id: l.id,
    eventId: l.eventId,
    event: l.event,
    integration: l.integration,
    entityName: l.entityName,
    entityId: l.entityId,
    status: l.status as IntegrationLogStatus,
    attempts: l.attempts,
    responseStatus: l.responseStatus,
    error: l.error,
    replayed: l.replayed,
    occurredAt: l.occurredAt.toISOString(),
    lastAttemptAt: l.lastAttemptAt?.toISOString() ?? null,
    nextAttemptAt: l.nextAttemptAt?.toISOString() ?? null,
    canReplay: l.status !== 'pending' && !!l.webhook && !l.webhook.deletedAt,
  };
}

export async function listLogs(companyId: string, q: IntegrationLogQuery): Promise<Paginated<IntegrationLogDTO>> {
  const where: Prisma.IntegrationLogWhereInput = {
    companyId,
    ...(q.status.length ? { status: { in: q.status } } : {}),
    ...(q.search ? { OR: [{ event: { contains: q.search, mode: 'insensitive' } }, { integration: { contains: q.search, mode: 'insensitive' } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.integrationLog.findMany({ where, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], skip: q.page * q.pageSize, take: q.pageSize, include: { webhook: { select: { deletedAt: true } } } }),
    prisma.integrationLog.count({ where }),
  ]);
  return { data: rows.map(logDTO), total, page: q.page, pageSize: q.pageSize };
}

/** Sends a finished delivery again as a new event (new event id, marked replayed). */
export async function replayLog(auth: AuthContext, id: string): Promise<IntegrationLogDTO> {
  const l = await prisma.integrationLog.findFirst({ where: { id, companyId: auth.companyId }, include: { webhook: { select: { deletedAt: true, name: true } } } });
  if (!l) throw notFound('Log entry not found.');
  if (l.status === 'pending') throw badRequest('This delivery is still being retried.');
  if (!l.webhook || l.webhook.deletedAt) throw badRequest('The webhook for this delivery was deleted.');
  const now = new Date();
  const eventId = randomUUID();
  const old = l.payload as { data?: unknown };
  const row = await prisma.integrationLog.create({
    data: {
      companyId: auth.companyId,
      webhookId: l.webhookId,
      eventId,
      event: l.event,
      integration: l.webhook.name,
      entityName: l.entityName,
      entityId: l.entityId,
      payload: payloadFor(eventId, l.event, now, old.data ?? null) as Prisma.InputJsonValue,
      replayed: true,
      occurredAt: now,
      nextAttemptAt: now,
    },
  });
  const done = (await attemptDelivery(row.id, now)) ?? row;
  return logDTO({ ...done, webhook: { deletedAt: null } });
}
