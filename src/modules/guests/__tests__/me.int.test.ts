import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { admin, guest, partnerStaff } from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import { issueTestToken } from '../../../../test/helpers/auth.js';
import { expectBalanceConsistent } from '../../../../test/helpers/points.js';
import { meResponseSchema } from '../guest.schemas.js';

const ctx = createTestContext();

describe('GET /v1/me', () => {
  it('returns the guest profile with points and locale', async () => {
    const { guest: row, actor } = await guest({ points: 300, verified: true });

    const response = await request(ctx.app).get('/v1/me').set(actor.header);

    expect(response.status).toBe(200);
    const profile = meResponseSchema.parse(response.body.data);
    expect(profile).toMatchObject({
      role: 'guest',
      id: row.id,
      email: row.email,
      fullName: 'Test Guest',
      preferredLocale: 'en',
      pointsBalance: 300,
    });
    if (profile.role !== 'guest') {
      throw new Error(`expected a guest profile, got ${profile.role}`);
    }
    expect(profile.emailVerifiedAt).not.toBeNull();
  });

  it('fills email verification from Supabase and grants the bonus once', async () => {
    const { guest: row, actor } = await guest({ verified: false, points: 0 });
    ctx.supabaseAdmin.addUser({
      id: row.authUserId,
      email: row.email,
      emailConfirmedAt: '2026-11-04T10:00:00.000Z',
    });

    const first = await request(ctx.app).get('/v1/me').set(actor.header);
    const second = await request(ctx.app).get('/v1/me').set(actor.header);

    expect(meResponseSchema.parse(first.body.data)).toMatchObject({
      pointsBalance: 500,
      emailVerifiedAt: '2026-11-04T10:00:00.000Z',
    });
    expect(meResponseSchema.parse(second.body.data)).toMatchObject({ pointsBalance: 500 });
    expect(await ctx.prisma.pointsLedger.count()).toBe(1);
    await expectBalanceConsistent(row.id);
  });

  it('returns the partner profile for a partner-side login', async () => {
    const { partner, staff, actor } = await partnerStaff({ staffRole: 'MANAGER' });

    const response = await request(ctx.app).get('/v1/me').set(actor.header);

    expect(response.status).toBe(200);
    expect(meResponseSchema.parse(response.body.data)).toEqual({
      role: 'partner',
      staffId: staff.id,
      email: staff.email,
      fullName: staff.fullName,
      staffRole: 'MANAGER',
      partner: {
        id: partner.id,
        businessName: partner.businessName,
        status: 'VERIFIED',
      },
    });
  });

  it('returns the admin profile with the admin role', async () => {
    const { admin: row, actor } = await admin({ role: 'FINANCE' });

    const response = await request(ctx.app).get('/v1/me').set(actor.header);

    expect(response.status).toBe(200);
    expect(meResponseSchema.parse(response.body.data)).toMatchObject({
      role: 'admin',
      id: row.id,
      adminRole: 'FINANCE',
    });
  });

  it('rejects a soft-deleted guest', async () => {
    const { actor } = await guest({ deleted: true });

    const response = await request(ctx.app).get('/v1/me').set(actor.header);

    expect(response.status).toBe(403);
    expect(response.body.error).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('rejects a claimed role that has no actor row', async () => {
    const authUserId = randomUUID();
    const token = issueTestToken({
      sub: authUserId,
      email: 'nobody@example.test',
      role: 'admin',
    });

    const response = await request(ctx.app)
      .get('/v1/me')
      .set({ authorization: `Bearer ${token}` });

    expect(response.status).toBe(403);
    expect(response.body.error).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('cannot be escalated through user_metadata', async () => {
    const { guest: row } = await guest();
    const token = issueTestToken({
      sub: row.authUserId,
      email: row.email,
      userMetadataRole: 'admin',
    });

    const response = await request(ctx.app)
      .get('/v1/me')
      .set({ authorization: `Bearer ${token}` });

    expect(response.status).toBe(403);
    expect(response.body.error).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('rejects a token that is not in the expected format', async () => {
    const response = await request(ctx.app)
      .get('/v1/me')
      .set({ authorization: 'Bearer not-a-token' });

    expect(response.status).toBe(401);
  });
});

describe('PATCH /v1/me', () => {
  it('updates the guest profile fields', async () => {
    const { guest: row, actor } = await guest({ verified: true });

    const response = await request(ctx.app)
      .patch('/v1/me')
      .set(actor.header)
      .send({ fullName: 'Ada Obi', phone: '+2348012345678', preferredLocale: 'pcm' });

    expect(response.status).toBe(200);
    expect(meResponseSchema.parse(response.body.data)).toMatchObject({
      fullName: 'Ada Obi',
      phone: '+2348012345678',
      preferredLocale: 'pcm',
    });

    const stored = await ctx.prisma.guest.findUniqueOrThrow({ where: { id: row.id } });
    expect(stored.fullName).toBe('Ada Obi');
    expect(stored.preferredLocale).toBe('pcm');
  });

  it('clears the phone with null', async () => {
    const { actor } = await guest({ verified: true });

    await request(ctx.app)
      .patch('/v1/me')
      .set(actor.header)
      .send({ phone: '+2348099999999' });
    const response = await request(ctx.app).patch('/v1/me').set(actor.header).send({ phone: null });

    expect(response.status).toBe(200);
    expect(meResponseSchema.parse(response.body.data)).toMatchObject({ phone: null });
  });

  it('rejects an empty body', async () => {
    const { actor } = await guest({ verified: true });

    const response = await request(ctx.app).patch('/v1/me').set(actor.header).send({});

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects fields the guest does not own', async () => {
    const { actor } = await guest({ verified: true, points: 10 });

    const response = await request(ctx.app)
      .patch('/v1/me')
      .set(actor.header)
      .send({ pointsBalance: 99_999 });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a bad phone number', async () => {
    const { actor } = await guest({ verified: true });

    const response = await request(ctx.app)
      .patch('/v1/me')
      .set(actor.header)
      .send({ phone: '0801 234 5678' });

    expect(response.status).toBe(400);
  });

  it('is guest only', async () => {
    const { actor } = await partnerStaff();

    const response = await request(ctx.app)
      .patch('/v1/me')
      .set(actor.header)
      .send({ fullName: 'Not Allowed' });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });
});
