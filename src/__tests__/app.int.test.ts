import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../app.js';
import type { PrismaClient } from '../lib/prisma.js';
import { prisma } from '../lib/prisma.js';

/** Mirrors the error envelope in API.md. Every failure must match it. */
const errorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.unknown().optional(),
    requestId: z.string().min(1),
  }),
});

const app = createApp();

describe('health and readiness', () => {
  it('answers /health with liveness data', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      data: { status: 'ok' },
    });
    expect(response.headers['x-request-id']).toBeDefined();
  });

  it('answers /ready when the database is reachable', async () => {
    const response = await request(app).get('/ready');

    expect(response.status).toBe(200);
    expect(response.body.data.checks.database).toBe('ok');
    expect(['ok', 'not_started']).toContain(response.body.data.checks.jobs);
  });

  it('reports SERVICE_UNAVAILABLE when the database cannot be reached', async () => {
    const unreachable = {
      $queryRaw: () => Promise.reject(new Error('connect ECONNREFUSED')),
    } as unknown as PrismaClient;

    const response = await request(createApp({ prisma: unreachable })).get('/ready');

    expect(response.status).toBe(503);
    const parsed = errorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(parsed.error.details).toEqual({ database: 'unreachable' });
  });

  it('reports the job queue as ok once the worker created its schema', async () => {
    await prisma.$executeRawUnsafe('create schema if not exists pgboss');
    try {
      const response = await request(app).get('/ready');
      expect(response.body.data.checks.jobs).toBe('ok');
    } finally {
      await prisma.$executeRawUnsafe('drop schema if exists pgboss cascade');
    }
  });
});

describe('request ids', () => {
  it('echoes a caller supplied request id', async () => {
    const response = await request(app).get('/health').set('x-request-id', 'checkout-123');

    expect(response.headers['x-request-id']).toBe('checkout-123');
  });

  it('issues a request id when the caller did not send one', async () => {
    const response = await request(app).get('/health');
    expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('ignores an unsafe request id instead of logging it', async () => {
    const response = await request(app).get('/health').set('x-request-id', 'not a valid id');

    expect(response.headers['x-request-id']).not.toBe('not a valid id');
  });
});

describe('errors', () => {
  it('returns the error envelope with a traceable request id for unknown routes', async () => {
    const response = await request(app).get('/v1/does-not-exist');

    expect(response.status).toBe(404);
    const parsed = errorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe('NOT_FOUND');
    expect(parsed.error.requestId).toBe(response.headers['x-request-id']);
  });

  it('rejects malformed JSON with VALIDATION_ERROR', async () => {
    const response = await request(app)
      .post('/v1/webhooks/paystack')
      .set('content-type', 'application/json')
      .send('{"event":');

    expect(response.status).toBe(400);
    expect(errorEnvelopeSchema.parse(response.body).error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a body over the size limit without leaking internals', async () => {
    const response = await request(app)
      .post('/v1/webhooks/paystack')
      .set('content-type', 'application/json')
      .send(JSON.stringify({ padding: 'x'.repeat(1_100_000) }));

    expect(response.status).toBe(413);
    const parsed = errorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe('VALIDATION_ERROR');
    expect(parsed.error.message).not.toContain('stack');
  });

  it('rate limits with the documented code', async () => {
    const limitedApp = createApp({ rateLimit: { windowMs: 60_000, limit: 2 } });

    await request(limitedApp).get('/health');
    await request(limitedApp).get('/health');
    const response = await request(limitedApp).get('/health');

    expect(response.status).toBe(429);
    expect(errorEnvelopeSchema.parse(response.body).error.code).toBe('RATE_LIMITED');
  });
});

describe('security headers and CORS', () => {
  it('sets helmet headers', async () => {
    const response = await request(app).get('/health');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('allows an origin on the allowlist', async () => {
    const response = await request(app)
      .get('/health')
      .set('origin', 'http://localhost:3000');

    expect(response.status).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:3000');
  });

  it('refuses an origin that is not on the allowlist', async () => {
    const response = await request(app).get('/health').set('origin', 'https://evil.example');

    expect(response.status).toBe(403);
    expect(errorEnvelopeSchema.parse(response.body).error.code).toBe('FORBIDDEN');
  });
});
