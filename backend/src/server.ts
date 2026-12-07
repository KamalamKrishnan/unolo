import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './db.js';
import { logger } from './utils/logger.js';
import { startReportScheduler, stopReportScheduler } from './services/reports/schedules.service.js';

const app = createApp();
const server = app.listen(env.PORT, () => logger.info(`API listening on http://localhost:${env.PORT}`));
// Scheduled reports run in the API process (tests import the app without starting it).
startReportScheduler();

async function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  stopReportScheduler();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandled rejection'));
