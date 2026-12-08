import { z } from 'zod';
import { listQuerySchema, type Option } from './organization.js';

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

/**
 * Business events other systems can subscribe to (webhooks) and that communication rules react to.
 * Raised after the change is saved, alongside the in-app notifications.
 */
export const APP_EVENTS = [
  'leave.submitted',
  'leave.approved',
  'leave.rejected',
  'regularisation.submitted',
  'regularisation.approved',
  'regularisation.rejected',
  'expense.submitted',
  'expense.approved',
  'expense.rejected',
  'expense.paid',
  'order.placed',
  'order.approved',
  'order.rejected',
  'order.cancelled',
  'task.assigned',
] as const;
export type AppEvent = (typeof APP_EVENTS)[number];

export const APP_EVENT_LABELS: Record<AppEvent, string> = {
  'leave.submitted': 'Leave requested',
  'leave.approved': 'Leave approved',
  'leave.rejected': 'Leave rejected',
  'regularisation.submitted': 'Regularisation requested',
  'regularisation.approved': 'Regularisation approved',
  'regularisation.rejected': 'Regularisation rejected',
  'expense.submitted': 'Expense claim submitted',
  'expense.approved': 'Expense claim approved',
  'expense.rejected': 'Expense claim rejected',
  'expense.paid': 'Expense claim paid',
  'order.placed': 'Order placed',
  'order.approved': 'Order approved',
  'order.rejected': 'Order rejected',
  'order.cancelled': 'Order cancelled',
  'task.assigned': 'Task assigned',
};

/* ------------------------------------------------------------------ */
/* Webhooks                                                            */
/* ------------------------------------------------------------------ */

export const WEBHOOK_MAX_ATTEMPTS = 5;
export const WEBHOOK_TIMEOUT_MS = 5000;

export const webhookInputSchema = z.object({
  name: z.string({ error: 'Name is required' }).trim().min(1, 'Name is required').max(60, 'Name must be 60 characters or fewer'),
  url: z
    .string({ error: 'URL is required' })
    .trim()
    .max(500, 'URL must be 500 characters or fewer')
    .url('Enter a full URL, e.g. https://example.com/hooks/fieldops')
    .refine((u) => /^https?:\/\//i.test(u), 'Use an http(s) URL'),
  events: z.array(z.enum(APP_EVENTS, 'Choose events from the list')).min(1, 'Choose at least one event').max(APP_EVENTS.length),
  active: z.boolean().default(true),
});
export type WebhookInput = z.input<typeof webhookInputSchema>;

export interface WebhookDTO {
  id: string;
  name: string;
  url: string;
  events: AppEvent[];
  active: boolean;
  /** Last 4 characters of the signing secret. */
  secretHint: string;
  lastDelivery: { status: IntegrationLogStatus; at: string } | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Returned once, on create or secret rotation. */
export interface WebhookWithSecretDTO extends WebhookDTO {
  secret: string;
}

export const INTEGRATION_LOG_STATUSES = ['pending', 'succeeded', 'failed'] as const;
export type IntegrationLogStatus = (typeof INTEGRATION_LOG_STATUSES)[number];
export const INTEGRATION_LOG_STATUS_LABELS: Record<IntegrationLogStatus, string> = { pending: 'Pending', succeeded: 'Succeeded', failed: 'Failed' };

export const integrationLogQuerySchema = listQuerySchema.extend({
  status: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (v === undefined ? [] : (Array.isArray(v) ? v : v.split(',')).filter(Boolean)))
    .pipe(z.array(z.enum(INTEGRATION_LOG_STATUSES, 'Choose statuses from the list'))),
});
export type IntegrationLogQuery = z.output<typeof integrationLogQuerySchema>;

export interface IntegrationLogDTO {
  id: string;
  /** The event id sent in the payload (same for retries; new for replays). */
  eventId: string;
  event: string;
  integration: string;
  entityName: string;
  entityId: string | null;
  status: IntegrationLogStatus;
  attempts: number;
  responseStatus: number | null;
  error: string | null;
  replayed: boolean;
  occurredAt: string;
  lastAttemptAt: string | null;
  nextAttemptAt: string | null;
  canReplay: boolean;
}

/**
 * Third-party connectors shown on the Integrations tab. None ships with credentials, so each is
 * "Not configured" until a provider is set up on the server; nothing pretends to connect.
 */
export const INTEGRATION_CATALOG = [
  { key: 'crm', name: 'CRM sync', description: 'Push clients, orders and visits to a CRM.' },
  { key: 'accounting', name: 'Accounting', description: 'Send approved expenses and orders to accounting software.' },
  { key: 'hrms', name: 'HRMS / Payroll', description: 'Share attendance and leave with a payroll system.' },
  { key: 'spreadsheet', name: 'Spreadsheet export', description: 'Keep a spreadsheet updated with daily attendance.' },
] as const;
export interface IntegrationDTO {
  key: string;
  name: string;
  description: string;
  status: 'not_configured';
  reason: string;
}

/* ------------------------------------------------------------------ */
/* Communication rules                                                 */
/* ------------------------------------------------------------------ */

/**
 * Settings → Communication Rules: send a message to someone when an event happens for an employee of
 * the chosen teams. Only email exists as a channel, and it is delivered only where a mail transport is
 * configured (in development it is written to the server log). SMS and WhatsApp are listed as not
 * configured. Recipients, events and channels are Inferred from the reference's form labels.
 */
export const COMMUNICATION_RECIPIENTS = ['employee', 'reporting_manager', 'custom'] as const;
export type CommunicationRecipient = (typeof COMMUNICATION_RECIPIENTS)[number];
export const COMMUNICATION_RECIPIENT_LABELS: Record<CommunicationRecipient, string> = { employee: 'The employee', reporting_manager: 'Reporting manager', custom: 'Custom email' };

export const COMMUNICATION_CHANNELS = ['email', 'sms', 'whatsapp'] as const;
export type CommunicationChannel = (typeof COMMUNICATION_CHANNELS)[number];
export const COMMUNICATION_CHANNEL_LABELS: Record<CommunicationChannel, string> = { email: 'Email', sms: 'SMS', whatsapp: 'WhatsApp' };
/** Channels with no provider in this product. */
export const UNAVAILABLE_CHANNELS: readonly CommunicationChannel[] = ['sms', 'whatsapp'];

export const communicationRuleInputSchema = z
  .object({
    recipient: z.enum(COMMUNICATION_RECIPIENTS, 'Choose who to send to'),
    contact: z
      .string()
      .trim()
      .max(60, 'Email must be 60 characters or fewer')
      .nullish()
      .transform((v) => v || null),
    event: z.enum(APP_EVENTS, 'Choose when to send'),
    channel: z.enum(COMMUNICATION_CHANNELS, 'Choose how to send'),
    /** Empty = every team. */
    teamIds: z.array(z.uuid()).max(200).default([]),
    active: z.boolean().default(true),
  })
  .superRefine((r, ctx) => {
    if (UNAVAILABLE_CHANNELS.includes(r.channel)) ctx.addIssue({ code: 'custom', path: ['channel'], message: `${COMMUNICATION_CHANNEL_LABELS[r.channel]} is not configured` });
    if (r.recipient === 'custom') {
      if (!r.contact) ctx.addIssue({ code: 'custom', path: ['contact'], message: 'Enter an email address' });
      else if (!z.email().safeParse(r.contact).success) ctx.addIssue({ code: 'custom', path: ['contact'], message: 'Enter a valid email address' });
    }
  })
  .transform((r) => ({ ...r, contact: r.recipient === 'custom' ? r.contact!.toLowerCase() : null }));
export type CommunicationRuleInput = z.input<typeof communicationRuleInputSchema>;
export type CommunicationRuleInputParsed = z.output<typeof communicationRuleInputSchema>;

export interface CommunicationRuleDTO {
  id: string;
  recipient: CommunicationRecipient;
  contact: string | null;
  event: AppEvent;
  channel: CommunicationChannel;
  teams: Option[];
  active: boolean;
  createdBy: string | null;
  createdAt: string;
}

export const COMMUNICATION_STATUSES = ['logged', 'skipped'] as const;
export type CommunicationStatus = (typeof COMMUNICATION_STATUSES)[number];

export interface CommunicationLogDTO {
  id: string;
  ruleId: string | null;
  event: AppEvent;
  channel: CommunicationChannel;
  to: string | null;
  subject: string;
  /** logged: written to the server's mail log (no mail provider); skipped: not sent, see detail. */
  status: CommunicationStatus;
  detail: string | null;
  createdAt: string;
}

export interface CommunicationSettingsDTO {
  rules: CommunicationRuleDTO[];
  /** Whether email is delivered anywhere ("log" in development). */
  emailTransport: 'log' | 'none';
}
