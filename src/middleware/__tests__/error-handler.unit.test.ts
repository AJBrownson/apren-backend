import type { Request, Response } from 'express';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError } from '../../lib/errors.js';
import { errorHandler } from '../error-handler.js';

interface Envelope {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId: string;
  };
}

interface FakeResponse {
  readonly res: Response;
  readonly statusCode: () => number | undefined;
  readonly body: () => Envelope | undefined;
}

function fakeResponse(headersSent = false): FakeResponse {
  let statusCode: number | undefined;
  let body: Envelope | undefined;

  const res = {
    headersSent,
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: Envelope) {
      body = payload;
      return res;
    },
  } as unknown as Response;

  return { res, statusCode: () => statusCode, body: () => body };
}

const request = { requestId: 'req-123' } as unknown as Request;
const noop = (): void => undefined;

describe('errorHandler', () => {
  it('formats an AppError with its code, status, details and request id', () => {
    const response = fakeResponse();

    errorHandler(new AppError('ROOM_UNAVAILABLE', 409, { listingId: 'l1' }), request, response.res, noop);

    expect(response.statusCode()).toBe(409);
    expect(response.body()).toEqual({
      error: {
        code: 'ROOM_UNAVAILABLE',
        message: 'That room is no longer available for the selected dates.',
        details: { listingId: 'l1' },
        requestId: 'req-123',
      },
    });
  });

  it('formats a zod validation failure as VALIDATION_ERROR with the failing paths', () => {
    const result = z.object({ email: z.email() }).strict().safeParse({ email: 'nope' });
    if (result.success) {
      throw new Error('fixture should not parse');
    }
    const response = fakeResponse();

    errorHandler(result.error, request, response.res, noop);

    expect(response.statusCode()).toBe(400);
    expect(response.body()?.error.code).toBe('VALIDATION_ERROR');
    expect(response.body()?.error.details).toEqual({
      issues: [{ path: 'email', code: 'invalid_format' }],
    });
  });

  it('reports malformed JSON as VALIDATION_ERROR', () => {
    const error = Object.assign(new SyntaxError('Unexpected token'), {
      status: 400,
      type: 'entity.parse.failed',
    });
    const response = fakeResponse();

    errorHandler(error, request, response.res, noop);

    expect(response.statusCode()).toBe(400);
    expect(response.body()?.error).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(response.body()?.error.message).toBe('The request body is not valid JSON.');
  });

  it('reports an oversized body as VALIDATION_ERROR with 413', () => {
    const error = Object.assign(new Error('too large'), {
      status: 413,
      type: 'entity.too.large',
    });
    const response = fakeResponse();

    errorHandler(error, request, response.res, noop);

    expect(response.statusCode()).toBe(413);
    expect(response.body()?.error.code).toBe('VALIDATION_ERROR');
  });

  it('hides unexpected errors behind INTERNAL_ERROR', () => {
    const response = fakeResponse();

    errorHandler(
      new Error('prisma exploded: connection string postgres://secret'),
      request,
      response.res,
      noop,
    );

    expect(response.statusCode()).toBe(500);
    expect(response.body()).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong on our side.',
        requestId: 'req-123',
      },
    });
    expect(JSON.stringify(response.body())).not.toContain('secret');
  });

  it('does nothing when the response has already been sent', () => {
    const response = fakeResponse(true);

    errorHandler(new AppError('NOT_FOUND'), request, response.res, noop);

    expect(response.statusCode()).toBeUndefined();
    expect(response.body()).toBeUndefined();
  });
});
