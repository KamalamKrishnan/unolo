/**
 * Business events, raised next to the in-app notifications (services/notifications/events.ts) after a
 * change is saved. Each event goes to the subscribed webhooks and the matching communication rules.
 * Never throws: an event must not fail the request that raised it.
 */
import type { AppEvent } from '@fieldops/shared';
import { logger } from '../../utils/logger.js';
import { dispatchCommunication } from './communication.service.js';
import { enqueueWebhooks } from './webhooks.service.js';

export interface PublishedEvent {
  companyId: string;
  event: AppEvent;
  entity: { name: string; id: string };
  employee: { id: string; firstName: string; lastName: string; internalId: string | null };
  /** One line, the same text as the notification body. */
  summary: string;
  /** Extra non-sensitive fields for the webhook payload. */
  data?: Record<string, unknown>;
}

export async function publish(e: PublishedEvent) {
  const name = `${e.employee.firstName} ${e.employee.lastName}`.trim();
  try {
    await enqueueWebhooks(e.companyId, {
      event: e.event,
      entity: e.entity,
      data: { ...e.data, summary: e.summary, employee: { id: e.employee.id, name, internalId: e.employee.internalId } },
    });
  } catch (err) {
    logger.error({ err, event: e.event }, 'webhook enqueue failed');
  }
  try {
    await dispatchCommunication(e.companyId, e.event, { employeeId: e.employee.id, name, summary: e.summary });
  } catch (err) {
    logger.error({ err, event: e.event }, 'communication rules failed');
  }
}
