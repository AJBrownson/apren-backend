import type { RequestHandler } from 'express';
import { pinoHttp } from 'pino-http';
import { logger } from '../lib/logger.js';

export type ResponseLogLevel = 'error' | 'warn' | 'info';

/** Response log level, split out so it can be tested without a live request. */
export function logLevelFor(statusCode: number, hasError: boolean): ResponseLogLevel {
  if (hasError || statusCode >= 500) {
    return 'error';
  }
  return statusCode >= 400 ? 'warn' : 'info';
}

export interface RequestLoggingOptions {
  /** Tests keep this off so a passing run prints nothing. */
  readonly autoLogging: boolean;
}

/** One structured line per request, keyed by the request id our middleware assigned. */
export function requestLoggingMiddleware(options: RequestLoggingOptions): RequestHandler {
  return pinoHttp({
    logger,
    genReqId: (req) => (req as unknown as { requestId: string }).requestId,
    autoLogging: options.autoLogging,
    customLogLevel: (_req, res, error) => logLevelFor(res.statusCode, error !== undefined),
    serializers: {
      req: (req) => ({ id: req.id, method: req.method, url: req.url }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
  });
}
