import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { errorMessageFor, isAppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId: string;
  };
}

interface BodyParserError extends Error {
  status?: number;
  type?: string;
  statusCode?: number;
}

function isBodyParserError(error: unknown): error is BodyParserError {
  return error instanceof Error && ('type' in error || 'status' in error);
}

function zodDetails(error: ZodError): unknown {
  return {
    issues: error.issues.map((issue) => ({
      path: issue.path.join('.'),
      code: issue.code,
    })),
  };
}

function buildEnvelope(
  code: string,
  message: string,
  requestId: string,
  details?: unknown,
): ErrorEnvelope {
  const envelope: ErrorEnvelope = { error: { code, message, requestId } };
  if (details !== undefined) {
    envelope.error.details = details;
  }
  return envelope;
}

/**
 * Single place that turns any thrown value into the API.md error envelope. Unknown
 * errors are logged and reported as a generic 500: no stacks, no internals.
 */
export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const requestIdValue = req.requestId ?? 'unknown';

  // CORS preflight failures and other already-sent responses: let Express close it.
  if (res.headersSent) {
    return;
  }

  if (isAppError(error)) {
    if (error.httpStatus >= 500) {
      logger.error({ requestId: requestIdValue, code: error.code }, error.message);
    }
    res
      .status(error.httpStatus)
      .json(buildEnvelope(error.code, error.message, requestIdValue, error.details));
    return;
  }

  if (error instanceof ZodError) {
    res
      .status(400)
      .json(
        buildEnvelope(
          'VALIDATION_ERROR',
          errorMessageFor('VALIDATION_ERROR'),
          requestIdValue,
          zodDetails(error),
        ),
      );
    return;
  }

  if (isBodyParserError(error)) {
    const status = error.status ?? error.statusCode ?? 500;
    if (status === 413) {
      res
        .status(413)
        .json(buildEnvelope('VALIDATION_ERROR', 'The request body is too large.', requestIdValue));
      return;
    }
    if (status === 400) {
      res
        .status(400)
        .json(
          buildEnvelope('VALIDATION_ERROR', 'The request body is not valid JSON.', requestIdValue),
        );
      return;
    }
  }

  logger.error({ requestId: requestIdValue, err: error }, 'unhandled error');
  res
    .status(500)
    .json(buildEnvelope('INTERNAL_ERROR', errorMessageFor('INTERNAL_ERROR'), requestIdValue));
};
