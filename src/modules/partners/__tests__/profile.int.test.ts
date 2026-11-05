import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { partnerStaff } from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import { partnerProfileResponseSchema } from '../partners.schemas.js';

const ctx = createTestContext();

describe('GET /v1/partner/profile', () => {
  it('returns the caller business and masks nothing that is already masked', async () => {
    const { partner, staff, actor } = await partnerStaff({
      staffRole: 'FRONT_DESK',
      partnerStatus: 'VERIFIED',
    });

    const response = await request(ctx.app).get('/v1/partner/profile').set(actor.header);

    expect(response.status).toBe(200);
    const profile = partnerProfileResponseSchema.parse(response.body).data;
    expect(profile.partner).toMatchObject({
      id: partner.id,
      businessName: partner.businessName,
      status: 'VERIFIED',
    });
    expect(profile.staff).toMatchObject({ id: staff.id, role: 'FRONT_DESK' });
    expect(JSON.stringify(response.body)).not.toContain(staff.authUserId);
  });

  it('rejects a suspended partner with a machine-readable reason', async () => {
    const { actor } = await partnerStaff({ partnerStatus: 'SUSPENDED' });

    const response = await request(ctx.app).get('/v1/partner/profile').set(actor.header);

    expect(response.status).toBe(403);
    expect(response.body.error).toMatchObject({
      code: 'FORBIDDEN',
      details: { reason: 'partner_suspended' },
    });
  });

  it('rejects a deactivated staff member', async () => {
    const { actor } = await partnerStaff({ isActive: false });

    const response = await request(ctx.app).get('/v1/partner/profile').set(actor.header);

    expect(response.status).toBe(403);
    expect(response.body.error).toMatchObject({
      code: 'FORBIDDEN',
      details: { reason: 'inactive' },
    });
  });
});

describe('PATCH /v1/partner/profile', () => {
  it('lets the owner update the business and audits the change', async () => {
    const { partner, actor } = await partnerStaff();

    const response = await request(ctx.app)
      .patch('/v1/partner/profile')
      .set(actor.header)
      .send({ businessName: 'Ada Stays & Suites', contactPhone: '+2348099999999' });

    expect(response.status).toBe(200);
    expect(partnerProfileResponseSchema.parse(response.body).data.partner).toMatchObject({
      id: partner.id,
      businessName: 'Ada Stays & Suites',
      contactPhone: '+2348099999999',
      status: 'VERIFIED',
    });

    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'partner.profile_updated', entityId: partner.id },
    });
    expect(audit).not.toBeNull();
  });

  it('lets a manager update the business', async () => {
    const { actor } = await partnerStaff({ staffRole: 'MANAGER' });

    const response = await request(ctx.app)
      .patch('/v1/partner/profile')
      .set(actor.header)
      .send({ businessName: 'Manager Run Stays' });

    expect(response.status).toBe(200);
  });

  it('rejects front desk with wrong_staff_role', async () => {
    const { partner, actor } = await partnerStaff({ staffRole: 'FRONT_DESK' });

    const response = await request(ctx.app)
      .patch('/v1/partner/profile')
      .set(actor.header)
      .send({ businessName: 'Not Allowed' });

    expect(response.status).toBe(403);
    expect(response.body.error).toMatchObject({
      code: 'FORBIDDEN',
      details: { reason: 'wrong_staff_role' },
    });
    const stored = await ctx.prisma.partner.findUniqueOrThrow({ where: { id: partner.id } });
    expect(stored.businessName).toBe(partner.businessName);
  });

  it('clears the phone with null', async () => {
    const { actor } = await partnerStaff();
    await request(ctx.app)
      .patch('/v1/partner/profile')
      .set(actor.header)
      .send({ contactPhone: '+2348011111111' });

    const response = await request(ctx.app)
      .patch('/v1/partner/profile')
      .set(actor.header)
      .send({ contactPhone: null });

    expect(response.status).toBe(200);
    expect(partnerProfileResponseSchema.parse(response.body).data.partner.contactPhone).toBeNull();
  });

  it('rejects an empty body and unknown fields', async () => {
    const { actor } = await partnerStaff();

    const empty = await request(ctx.app)
      .patch('/v1/partner/profile')
      .set(actor.header)
      .send({});
    const unknown = await request(ctx.app)
      .patch('/v1/partner/profile')
      .set(actor.header)
      .send({ status: 'VERIFIED' });

    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('VALIDATION_ERROR');
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('moves a rejected partner back to review and clears the rejection', async () => {
    const { partner, actor } = await partnerStaff({ partnerStatus: 'REJECTED' });
    await ctx.prisma.partner.update({
      where: { id: partner.id },
      data: { rejectionReason: 'Proof of address is unreadable' },
    });

    const response = await request(ctx.app)
      .patch('/v1/partner/profile')
      .set(actor.header)
      .send({ businessName: partner.businessName });

    expect(response.status).toBe(200);
    const profile = partnerProfileResponseSchema.parse(response.body).data;
    expect(profile.partner.status).toBe('PENDING_REVIEW');
    expect(profile.partner.rejectionReason).toBeNull();

    const resubmitted = await ctx.prisma.auditLog.findFirst({
      where: { action: 'partner.resubmitted', entityId: partner.id },
    });
    expect(resubmitted).not.toBeNull();
  });

  it('never exposes another business', async () => {
    const first = await partnerStaff();
    const second = await partnerStaff();

    const response = await request(ctx.app).get('/v1/partner/profile').set(first.actor.header);

    expect(partnerProfileResponseSchema.parse(response.body).data.partner.id).toBe(
      first.partner.id,
    );
    expect(JSON.stringify(response.body)).not.toContain(second.partner.id);
  });
});
