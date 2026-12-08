import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './db.js';
import { logger } from './utils/logger.js';
import { startReportScheduler, stopReportScheduler } from './services/reports/schedules.service.js';
import { startNotificationCleanup, stopNotificationCleanup } from './services/notifications/notifications.service.js';
import { startAutoPunchOut, stopAutoPunchOut } from './services/attendance/punchRules.js';
import { startWebhookDispatcher, stopWebhookDispatcher } from './services/integrations/webhooks.service.js';
import { startDraftFileCleanup, stopDraftFileCleanup } from './services/files/files.service.js';

const app = createApp();
const server = app.listen(env.PORT, () => logger.info(`API listening on http://localhost:${env.PORT}`));
// Scheduled reports run in the API process (tests import the app without starting it).
startReportScheduler();
startNotificationCleanup();
startAutoPunchOut();
startWebhookDispatcher();
startDraftFileCleanup();

async function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  stopReportScheduler();
  stopNotificationCleanup();
  stopAutoPunchOut();
  stopWebhookDispatcher();
  stopDraftFileCleanup();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandled rejection'));
