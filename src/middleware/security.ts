import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { RequestHandler } from 'express';
import { HTTP } from '../config/constants.js';
import type { AppConfig } from '../config/env.js';
import { AppError } from '../lib/errors.js';

export function helmetMiddleware(): RequestHandler {
  return helmet();
}

/** Strict allowlist: a browser origin not on the list gets FORBIDDEN, not a silent pass. */
export function corsMiddleware(config: AppConfig): RequestHandler {
  return cors({
    origin(origin, callback) {
      if (origin === undefined || config.corsOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new AppError('FORBIDDEN', 403, { origin }));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'authorization',
      'content-type',
      'accept-language',
      'idempotency-key',
      HTTP.REQUEST_ID_HEADER,
    ],
    exposedHeaders: [HTTP.REQUEST_ID_HEADER],
  });
}

export function jsonBodyMiddleware(): RequestHandler {
  return express.json({ limit: HTTP.JSON_BODY_LIMIT });
}

export interface RateLimitOptions {
  readonly windowMs?: number;
  readonly limit?: number;
}

/** Global rate limit. Booking, auth and AI routes get stricter limits in their phases. */
export function rateLimitMiddleware(options: RateLimitOptions = {}): RequestHandler {
  return rateLimit({
    windowMs: options.windowMs ?? HTTP.RATE_LIMIT_WINDOW_MS,
    limit: options.limit ?? HTTP.RATE_LIMIT_MAX,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => {
      next(new AppError('RATE_LIMITED'));
    },
  });
}
