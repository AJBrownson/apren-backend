import express, { type Express } from 'express';
import { HTTP } from './config/constants.js';
import { config } from './config/env.js';
import type { PrismaClient } from './lib/prisma.js';
import { prisma as defaultPrisma } from './lib/prisma.js';
import { errorHandler } from './middleware/error-handler.js';
import { notFound } from './middleware/not-found.js';
import { requestId } from './middleware/request-id.js';
import { requestLoggingMiddleware } from './middleware/request-logging.js';
import {
  corsMiddleware,
  helmetMiddleware,
  jsonBodyMiddleware,
  rateLimitMiddleware,
  type RateLimitOptions,
} from './middleware/security.js';
import { createHealthRouter } from './routes/health.routes.js';
import { createApiRouter } from './routes/index.js';

export interface CreateAppOptions {
  /** Overridden in tests so the app can share the suite's client, or to simulate an outage. */
  readonly prisma?: PrismaClient;
  /** Tests lower this to prove the limiter returns RATE_LIMITED. */
  readonly rateLimit?: RateLimitOptions;
}

/** Express app factory with no `listen`, so Supertest can drive it directly. */
export function createApp(options: CreateAppOptions = {}): Express {
  const prisma = options.prisma ?? defaultPrisma;
  const app = express();

  app.disable('x-powered-by');
  // Render terminates TLS in front of the service; trust one proxy hop in production.
  app.set('trust proxy', config.isProduction ? 1 : false);

  app.use(requestId());
  app.use(requestLoggingMiddleware({ autoLogging: !config.isTest }));
  app.use(helmetMiddleware());
  app.use(corsMiddleware(config));
  app.use(jsonBodyMiddleware());
  app.use(rateLimitMiddleware(options.rateLimit));

  app.use(createHealthRouter({ prisma }));
  app.use(HTTP.API_PREFIX, createApiRouter());

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
