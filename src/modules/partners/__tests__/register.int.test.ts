import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { admin, guest, partnerStaff } from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import { issueTestToken } from '../../../../test/helpers/auth.js';
import { partnerProfileResponseSchema } from '../partners.schemas.js';

const ctx = createTestContext();

describe('POST /v1/partners/register', () => {
  it('registers the caller as the owner of a pending partner', async () => {
    const { guest: row, actor } = await guest({ verified: true });
    ctx.supabaseAdmin.addUser({ id: row.authUserId, email: row.email });

    const response = await request(ctx.app)
      .post('/v1/partners/register')
      .set(actor.header)
      .send({
        businessName: 'Ada Stays',
        fullName: 'Ada Obi',
        contactPhone: '+2348012345678',
      });

    expect(response.status).toBe(201);
    const profile = partnerProfileResponseSchema.parse(response.body).data;
    expect(profile.partner).toMatchObject({
      businessName: 'Ada Stays',
      contactEmail: row.email,
      contactPhone: '+2348012345678',
      status: 'PENDING_REVIEW',
      bankCode: null,
      bankAccountLast4: null,
      bankAccountName: null,
      subaccountCode: null,
      verifiedAt: null,
      rejectionReason: null,
    });
    expect(profile.staff).toMatchObject({
      email: row.email,
      fullName: 'Ada Obi',
      role: 'OWNER',
    });

    // The guest row survives the upgrade (single-role limitation documented in API.md).
    expect(await ctx.prisma.guest.count({ where: { id: row.id } })).toBe(1);
    expect(ctx.supabaseAdmin.roleOf(row.authUserId)).toBe('partner');

    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'partner.registered', entityId: profile.partner.id },
    });
    expect(audit).not.toBeNull();
    expect(audit?.actorType).toBe('PARTNER_STAFF');
  });

  it('is idempotent: a second call returns the same partner with 200', async () => {
    const { guest: row, actor } = await guest({ verified: true });
    ctx.supabaseAdmin.addUser({ id: row.authUserId, email: row.email });

    const first = await request(ctx.app)
      .post('/v1/partners/register')
      .set(actor.header)
      .send({ businessName: 'Ada Stays', fullName: 'Ada Obi' });
    const second = await request(ctx.app)
      .post('/v1/partners/register')
      .set(actor.header)
      .send({ businessName: 'Different Name', fullName: 'Ada Obi' });

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(partnerProfileResponseSchema.parse(second.body).data.partner.id).toBe(
      partnerProfileResponseSchema.parse(first.body).data.partner.id,
    );
    expect(await ctx.prisma.partner.count()).toBe(1);
    expect(await ctx.prisma.partnerStaff.count()).toBe(1);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'partner.registered' } })).toBe(1);
  });

  it('stores a separate contact email when one is given', async () => {
    const { guest: row, actor } = await guest({ verified: true });
    ctx.supabaseAdmin.addUser({ id: row.authUserId, email: row.email });

    const response = await request(ctx.app)
      .post('/v1/partners/register')
      .set(actor.header)
      .send({
        businessName: 'Ada Stays',
        fullName: 'Ada Obi',
        contactEmail: 'bookings@adastays.test',
      });

    expect(response.status).toBe(201);
    const stored = await ctx.prisma.partner.findFirstOrThrow();
    expect(stored.contactEmail).toBe('bookings@adastays.test');
  });

  it('returns the existing profile when an invited staff member calls it', async () => {
    const { partner, staff, actor } = await partnerStaff({ staffRole: 'MANAGER' });

    const response = await request(ctx.app)
      .post('/v1/partners/register')
      .set(actor.header)
      .send({ businessName: 'Another Business', fullName: 'Someone Else' });

    expect(response.status).toBe(200);
    expect(partnerProfileResponseSchema.parse(response.body).data).toMatchObject({
      partner: { id: partner.id },
      staff: { id: staff.id, role: 'MANAGER' },
    });
    expect(await ctx.prisma.partner.count()).toBe(1);
  });

  it('rejects an admin token: admins never own a partner', async () => {
    const { actor } = await admin();

    const response = await request(ctx.app)
      .post('/v1/partners/register')
      .set(actor.header)
      .send({ businessName: 'Admin Business', fullName: 'Admin' });

    expect(response.status).toBe(403);
    expect(response.body.error).toMatchObject({
      code: 'FORBIDDEN',
      details: { reason: 'role_mismatch' },
    });
  });

  it('requires a verified token', async () => {
    const response = await request(ctx.app)
      .post('/v1/partners/register')
      .send({ businessName: 'No Token', fullName: 'Nobody' });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('validates the body and rejects unknown fields', async () => {
    const authUserId = randomUUID();
    const token = issueTestToken({
      sub: authUserId,
      email: 'owner@example.test',
      role: 'guest',
    });

    const empty = await request(ctx.app)
      .post('/v1/partners/register')
      .set({ authorization: `Bearer ${token}` })
      .send({ fullName: 'Ada Obi' });
    const unknown = await request(ctx.app)
      .post('/v1/partners/register')
      .set({ authorization: `Bearer ${token}` })
      .send({ businessName: 'Ada Stays', fullName: 'Ada Obi', status: 'VERIFIED' });

    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('VALIDATION_ERROR');
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe('VALIDATION_ERROR');
    expect(await ctx.prisma.partner.count()).toBe(0);
  });
});
