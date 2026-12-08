import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { api } from './routes/index.js';
import { apiLimiter, errorHandler, uploadLimiter, notFoundHandler, originCheck, requestId, requireJson } from './middleware/common.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(requestId);
  app.use(pinoHttp({ logger, genReqId: (req) => req.id, autoLogging: { ignore: (req) => req.url === '/api/v1/health' } }));
  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGINS, credentials: true }));
  // File uploads (base64 data URLs up to 2 MB) get a larger limit on their route only.
  app.post('/api/v1/files', uploadLimiter, express.json({ limit: '3mb' }));
  app.post('/api/v1/imports/:kind', uploadLimiter, express.json({ limit: '2mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.use('/api', apiLimiter, originCheck, requireJson);
  app.use('/api/v1', api);
  app.use('/api', notFoundHandler);
  app.use(errorHandler);
  return app;
}
