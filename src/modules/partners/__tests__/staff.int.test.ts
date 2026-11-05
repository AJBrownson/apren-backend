import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  addPartnerStaff,
  partnerStaff,
} from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import { staffListResponseSchema } from '../partners.schemas.js';

const ctx = createTestContext();

function inviteBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    email: `invitee-${randomUUID()}@example.test`,
    fullName: 'Invited Staff',
    role: 'FRONT_DESK',
    ...overrides,
  };
}

describe('GET /v1/partner/staff', () => {
  it('lists only the caller business staff, owners first in creation order', async () => {
    const first = await partnerStaff();
    await addPartnerStaff(first.partner, { staffRole: 'MANAGER' });
    await partnerStaff();

    const response = await request(ctx.app).get('/v1/partner/staff').set(first.actor.header);

    expect(response.status).toBe(200);
    const staff = staffListResponseSchema.parse(response.body).data;
    expect(staff).toHaveLength(2);
    expect(staff[0]).toMatchObject({ id: first.staff.id, role: 'OWNER' });
    expect(staff[1]).toMatchObject({ role: 'MANAGER' });
    expect(JSON.stringify(response.body)).not.toContain('authUserId');
  });

  it('is owner only', async () => {
    const { actor } = await partnerStaff({ staffRole: 'MANAGER' });

    const response = await request(ctx.app).get('/v1/partner/staff').set(actor.header);

    expect(response.status).toBe(403);
    expect(response.body.error).toMatchObject({
      code: 'FORBIDDEN',
      details: { reason: 'wrong_staff_role' },
    });
  });
});

describe('POST /v1/partner/staff', () => {
  it('creates the login, the staff row and the partner_staff claim, then audits it', async () => {
    const { partner, actor } = await partnerStaff();
    const body = inviteBody({ role: 'MANAGER' });

    const response = await request(ctx.app)
      .post('/v1/partner/staff')
      .set(actor.header)
      .send(body);

    expect(response.status).toBe(201);
    const created = response.body.data as { id: string; role: string; isActive: boolean };
    expect(created).toMatchObject({ role: 'MANAGER', isActive: true });

    const stored = await ctx.prisma.partnerStaff.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.partnerId).toBe(partner.id);
    expect(stored.email).toBe(String(body['email']).toLowerCase());
    expect(ctx.supabaseAdmin.roleOf(stored.authUserId)).toBe('partner_staff');

    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'partner.staff_invited', entityId: created.id },
    });
    expect(audit).not.toBeNull();
  });

  it('refuses a second invite for the same email in the business', async () => {
    const { actor } = await partnerStaff();
    const body = inviteBody();

    await request(ctx.app).post('/v1/partner/staff').set(actor.header).send(body);
    const second = await request(ctx.app).post('/v1/partner/staff').set(actor.header).send(body);

    expect(second.status).toBe(409);
    expect(second.body.error).toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'email_in_use' },
    });
    expect(await ctx.prisma.partnerStaff.count()).toBe(2);
  });

  it('refuses an email that already has a Supabase login and writes no rows', async () => {
    const { actor } = await partnerStaff();
    const email = `existing-${randomUUID()}@example.test`;
    ctx.supabaseAdmin.addUser({ id: randomUUID(), email });

    const response = await request(ctx.app)
      .post('/v1/partner/staff')
      .set(actor.header)
      .send(inviteBody({ email }));

    expect(response.status).toBe(409);
    expect(response.body.error).toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'email_in_use' },
    });
    expect(await ctx.prisma.partnerStaff.count()).toBe(1);
  });

  it('is owner only', async () => {
    const { actor } = await partnerStaff({ staffRole: 'MANAGER' });

    const response = await request(ctx.app)
      .post('/v1/partner/staff')
      .set(actor.header)
      .send(inviteBody());

    expect(response.status).toBe(403);
    expect(response.body.error.details).toMatchObject({ reason: 'wrong_staff_role' });
  });

  it('validates the role and the email', async () => {
    const { actor } = await partnerStaff();

    const badRole = await request(ctx.app)
      .post('/v1/partner/staff')
      .set(actor.header)
      .send(inviteBody({ role: 'SUPER' }));
    const badEmail = await request(ctx.app)
      .post('/v1/partner/staff')
      .set(actor.header)
      .send(inviteBody({ email: 'not-an-email' }));

    expect(badRole.status).toBe(400);
    expect(badEmail.status).toBe(400);
  });
});

describe('PATCH /v1/partner/staff/:id', () => {
  it('promotes a manager and audits the role change', async () => {
    const { partner, actor } = await partnerStaff();
    const second = await addPartnerStaff(partner, { staffRole: 'MANAGER' });

    const response = await request(ctx.app)
      .patch(`/v1/partner/staff/${second.staff.id}`)
      .set(actor.header)
      .send({ role: 'OWNER', fullName: 'Now An Owner' });

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      id: second.staff.id,
      role: 'OWNER',
      fullName: 'Now An Owner',
    });
    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'partner.staff_updated', entityId: second.staff.id },
    });
    expect(audit).not.toBeNull();
  });

  it('keeps at least one active owner', async () => {
    const { staff, actor } = await partnerStaff();

    const demote = await request(ctx.app)
      .patch(`/v1/partner/staff/${staff.id}`)
      .set(actor.header)
      .send({ role: 'MANAGER' });
    const deactivate = await request(ctx.app)
      .patch(`/v1/partner/staff/${staff.id}`)
      .set(actor.header)
      .send({ isActive: false });

    expect(demote.status).toBe(409);
    expect(demote.body.error).toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'last_owner' },
    });
    expect(deactivate.status).toBe(409);
    expect(deactivate.body.error.details).toMatchObject({ reason: 'last_owner' });

    const stored = await ctx.prisma.partnerStaff.findUniqueOrThrow({ where: { id: staff.id } });
    expect(stored.role).toBe('OWNER');
    expect(stored.isActive).toBe(true);
  });

  it('allows demoting an owner when another active owner exists', async () => {
    const { partner, staff, actor } = await partnerStaff();
    await addPartnerStaff(partner, { staffRole: 'OWNER' });

    const response = await request(ctx.app)
      .patch(`/v1/partner/staff/${staff.id}`)
      .set(actor.header)
      .send({ role: 'MANAGER' });

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ role: 'MANAGER' });
  });

  it('returns 404 for another partner staff id', async () => {
    const first = await partnerStaff();
    const second = await partnerStaff();

    const response = await request(ctx.app)
      .patch(`/v1/partner/staff/${second.staff.id}`)
      .set(first.actor.header)
      .send({ role: 'OWNER' });

    expect(response.status).toBe(404);
    expect(response.body.error).toMatchObject({
      code: 'NOT_FOUND',
      details: { reason: 'staff_not_found' },
    });
  });

  it('rejects an empty body and a bad id', async () => {
    const { staff, actor } = await partnerStaff();

    const empty = await request(ctx.app)
      .patch(`/v1/partner/staff/${staff.id}`)
      .set(actor.header)
      .send({});
    const badId = await request(ctx.app)
      .patch('/v1/partner/staff/not-a-uuid')
      .set(actor.header)
      .send({ role: 'MANAGER' });

    expect(empty.status).toBe(400);
    expect(badId.status).toBe(400);
  });
});

describe('DELETE /v1/partner/staff/:id', () => {
  it('soft deletes the staff member and blocks their next request', async () => {
    const { partner, actor } = await partnerStaff();
    const second = await addPartnerStaff(partner, { staffRole: 'MANAGER' });

    const response = await request(ctx.app)
      .delete(`/v1/partner/staff/${second.staff.id}`)
      .set(actor.header);

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ id: second.staff.id, isActive: false });

    const blocked = await request(ctx.app)
      .get('/v1/partner/profile')
      .set(second.actor.header);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.details).toMatchObject({ reason: 'inactive' });

    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'partner.staff_deactivated', entityId: second.staff.id },
    });
    expect(audit).not.toBeNull();
  });

  it('refuses to remove the last owner', async () => {
    const { staff, actor } = await partnerStaff();

    const response = await request(ctx.app)
      .delete(`/v1/partner/staff/${staff.id}`)
      .set(actor.header);

    expect(response.status).toBe(409);
    expect(response.body.error.details).toMatchObject({ reason: 'last_owner' });
  });

  it('returns 404 for another partner staff id', async () => {
    const first = await partnerStaff();
    const second = await partnerStaff();

    const response = await request(ctx.app)
      .delete(`/v1/partner/staff/${second.staff.id}`)
      .set(first.actor.header);

    expect(response.status).toBe(404);
  });

  it('does not let a manager deactivate staff', async () => {
    const { partner } = await partnerStaff();
    const manager = await addPartnerStaff(partner, { staffRole: 'MANAGER' });
    const frontDesk = await addPartnerStaff(partner, { staffRole: 'FRONT_DESK' });

    const response = await request(ctx.app)
      .delete(`/v1/partner/staff/${frontDesk.staff.id}`)
      .set(manager.actor.header);

    expect(response.status).toBe(403);
    expect(response.body.error.details).toMatchObject({ reason: 'wrong_staff_role' });
    const stored = await ctx.prisma.partnerStaff.findUniqueOrThrow({
      where: { id: frontDesk.staff.id },
    });
    expect(stored.isActive).toBe(true);
  });
});
