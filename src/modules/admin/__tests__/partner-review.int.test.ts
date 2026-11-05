import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { FakePaystack } from '../../../../src/providers/paystack/paystack.fake.js';
import {
  admin,
  guest,
  partner,
  partnerStaff,
} from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import { testActor } from '../../../../test/helpers/auth.js';
import {
  adminPartnerDetailResponseSchema,
  adminPartnerListResponseSchema,
  partnerProfileResponseSchema,
} from '../../partners/partners.schemas.js';

const ctx = createTestContext();
const paystack = ctx.providers.paystack as FakePaystack;

beforeEach(() => {
  paystack.reset();
});

describe('GET /v1/admin/partners', () => {
  it('lists partners newest first and filters by status', async () => {
    const pending = await partner({ status: 'PENDING_REVIEW', businessName: 'Pending Biz' });
    await partner({ status: 'VERIFIED', businessName: 'Verified Biz' });

    const all = await request(ctx.app)
      .get('/v1/admin/partners')
      .set((await admin()).actor.header);
    const filtered = await request(ctx.app)
      .get('/v1/admin/partners?status=PENDING_REVIEW')
      .set((await admin()).actor.header);

    expect(all.status).toBe(200);
    const allBody = adminPartnerListResponseSchema.parse(all.body);
    expect(allBody.data).toHaveLength(2);
    expect(allBody.data[0]?.businessName).toBe('Verified Biz');
    expect(allBody.nextCursor).toBeNull();

    expect(filtered.status).toBe(200);
    const filteredBody = adminPartnerListResponseSchema.parse(filtered.body);
    expect(filteredBody.data).toHaveLength(1);
    expect(filteredBody.data[0]).toMatchObject({ id: pending.id, status: 'PENDING_REVIEW' });
  });

  it('pages with an opaque cursor without repeating or skipping rows', async () => {
    for (const name of ['First', 'Second', 'Third']) {
      await partner({ status: 'PENDING_REVIEW', businessName: `${name} Biz` });
    }
    const { actor } = await admin();

    const first = await request(ctx.app)
      .get('/v1/admin/partners?limit=2')
      .set(actor.header);
    const firstPage = adminPartnerListResponseSchema.parse(first.body);
    expect(firstPage.data).toHaveLength(2);
    expect(firstPage.nextCursor).not.toBeNull();

    const second = await request(ctx.app)
      .get(`/v1/admin/partners?limit=2&cursor=${String(firstPage.nextCursor)}`)
      .set(actor.header);
    const secondPage = adminPartnerListResponseSchema.parse(second.body);
    expect(secondPage.data).toHaveLength(1);
    expect(secondPage.nextCursor).toBeNull();

    const ids = [...firstPage.data, ...secondPage.data].map((row) => row.id);
    expect(new Set(ids).size).toBe(3);
  });

  it('rejects a malformed cursor and an unknown status', async () => {
    const { actor } = await admin();

    const cursor = await request(ctx.app)
      .get('/v1/admin/partners?cursor=not-a-cursor')
      .set(actor.header);
    const status = await request(ctx.app)
      .get('/v1/admin/partners?status=WHATEVER')
      .set(actor.header);

    expect(cursor.status).toBe(400);
    expect(status.status).toBe(400);
  });
});

describe('GET /v1/admin/partners/:id', () => {
  it('returns the partner with its staff for review', async () => {
    const { partner: business, staff, actor } = await partnerStaff({
      partnerStatus: 'PENDING_REVIEW',
    });

    const response = await request(ctx.app)
      .get(`/v1/admin/partners/${business.id}`)
      .set((await admin()).actor.header);

    expect(response.status).toBe(200);
    const detail = adminPartnerDetailResponseSchema.parse(response.body).data;
    expect(detail).toMatchObject({
      id: business.id,
      businessName: business.businessName,
      status: 'PENDING_REVIEW',
    });
    expect(detail.staff).toHaveLength(1);
    expect(detail.staff[0]).toMatchObject({ id: staff.id, role: 'OWNER' });
    expect(actor.authUserId).toBe(staff.authUserId);
  });

  it('returns 404 for an unknown partner', async () => {
    const response = await request(ctx.app)
      .get('/v1/admin/partners/00000000-0000-4000-8000-000000000000')
      .set((await admin()).actor.header);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });
});

describe('partner review lifecycle', () => {
  it('approves after bank details exist, creating exactly one subaccount end to end', async () => {
    const { guest: row, actor: guestActor } = await guest({ verified: true });
    ctx.supabaseAdmin.addUser({ id: row.authUserId, email: row.email });
    const reviewer = await admin({ role: 'REVIEWER' });

    const registration = await request(ctx.app)
      .post('/v1/partners/register')
      .set(guestActor.header)
      .send({ businessName: 'Ada Stays', fullName: 'Ada Obi' });
    const businessId = partnerProfileResponseSchema.parse(registration.body).data.partner.id;

    // Supabase has written the claim; the client refreshes and calls partner routes.
    const partnerActor = testActor({
      authUserId: row.authUserId,
      email: row.email,
      claimRole: 'partner',
    });

    const bank = await request(ctx.app)
      .post('/v1/partner/bank-details')
      .set(partnerActor.header)
      .send({ bankCode: '058', accountNumber: '0123456789' });
    expect(bank.status).toBe(200);
    expect(paystack.subaccountsCreated).toHaveLength(1);

    const approve = await request(ctx.app)
      .post(`/v1/admin/partners/${businessId}/approve`)
      .set(reviewer.actor.header);

    expect(approve.status).toBe(200);
    expect(approve.body.data).toMatchObject({ status: 'VERIFIED' });
    expect(approve.body.data.verifiedAt).not.toBeNull();

    const stored = await ctx.prisma.partner.findUniqueOrThrow({ where: { id: businessId } });
    expect(stored.verifiedByAdminId).toBe(reviewer.admin.id);
    expect(stored.paystackSubaccountCode).toBe('ACCT_test_1');
    // Approval itself creates nothing: the subaccount already exists.
    expect(paystack.subaccountsCreated).toHaveLength(1);

    const afterApproval = await request(ctx.app)
      .post('/v1/partner/bank-details')
      .set(partnerActor.header)
      .send({ bankCode: '044', accountNumber: '1111222233' });
    expect(afterApproval.status).toBe(409);
    expect(paystack.subaccountsCreated).toHaveLength(1);
    expect(paystack.subaccountUpdates).toHaveLength(0);

    expect(
      await ctx.prisma.auditLog.count({
        where: { action: 'partner.approved', entityId: businessId },
      }),
    ).toBe(1);
  });

  it('refuses approval when no settlement subaccount exists', async () => {
    const pending = await partner({ status: 'PENDING_REVIEW' });
    const { actor } = await admin();

    const response = await request(ctx.app)
      .post(`/v1/admin/partners/${pending.id}/approve`)
      .set(actor.header);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('SUBACCOUNT_MISSING');
    const stored = await ctx.prisma.partner.findUniqueOrThrow({ where: { id: pending.id } });
    expect(stored.status).toBe('PENDING_REVIEW');
  });

  it('refuses a second approval', async () => {
    const verified = await partner({
      status: 'VERIFIED',
      paystackSubaccountCode: 'ACCT_test_existing',
      bankAccountLast4: '6789',
      bankAccountName: 'ADA OBI',
      bankCode: '058',
    });
    const { actor } = await admin();

    const response = await request(ctx.app)
      .post(`/v1/admin/partners/${verified.id}/approve`)
      .set(actor.header);

    expect(response.status).toBe(409);
    expect(response.body.error.details).toMatchObject({ reason: 'invalid_status' });
  });

  it('rejects a pending partner with a reason and audits it', async () => {
    const pending = await partner({ status: 'PENDING_REVIEW' });
    const { actor } = await admin({ role: 'REVIEWER' });

    const response = await request(ctx.app)
      .post(`/v1/admin/partners/${pending.id}/reject`)
      .set(actor.header)
      .send({ reason: 'CAC certificate is missing' });

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'CAC certificate is missing',
    });
    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'partner.rejected', entityId: pending.id },
    });
    expect(audit?.diff).toMatchObject({ to: 'REJECTED', reason: 'CAC certificate is missing' });
  });

  it('requires a reason for rejection and only rejects a pending partner', async () => {
    const pending = await partner({ status: 'PENDING_REVIEW' });
    const verified = await partner({ status: 'VERIFIED' });
    const { actor } = await admin();

    const noReason = await request(ctx.app)
      .post(`/v1/admin/partners/${pending.id}/reject`)
      .set(actor.header)
      .send({});
    const wrongStatus = await request(ctx.app)
      .post(`/v1/admin/partners/${verified.id}/reject`)
      .set(actor.header)
      .send({ reason: 'Should be suspended instead' });

    expect(noReason.status).toBe(400);
    expect(wrongStatus.status).toBe(409);
  });

  it('suspends a verified partner and blocks its staff immediately', async () => {
    const { partner: business, actor: partnerActor } = await partnerStaff();
    const { actor } = await admin();

    const response = await request(ctx.app)
      .post(`/v1/admin/partners/${business.id}/suspend`)
      .set(actor.header)
      .send({ reason: 'Repeated guest complaints' });

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ status: 'SUSPENDED' });

    const blocked = await request(ctx.app)
      .get('/v1/partner/profile')
      .set(partnerActor.header);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.details).toMatchObject({ reason: 'partner_suspended' });

    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'partner.suspended', entityId: business.id },
    });
    expect(audit).not.toBeNull();
  });

  it('only suspends a verified partner', async () => {
    const pending = await partner({ status: 'PENDING_REVIEW' });
    const { actor } = await admin();

    const response = await request(ctx.app)
      .post(`/v1/admin/partners/${pending.id}/suspend`)
      .set(actor.header)
      .send({ reason: 'Not verified yet' });

    expect(response.status).toBe(409);
  });

  it('reserves review actions to SUPER and REVIEWER', async () => {
    const pending = await partner({ status: 'PENDING_REVIEW' });
    const { actor } = await admin({ role: 'FINANCE' });

    const response = await request(ctx.app)
      .post(`/v1/admin/partners/${pending.id}/approve`)
      .set(actor.header);

    expect(response.status).toBe(403);
    expect(response.body.error).toMatchObject({
      code: 'FORBIDDEN',
      details: { reason: 'wrong_admin_role' },
    });
  });

  it('returns 404 for unknown partners on every review action', async () => {
    const { actor } = await admin();
    const missing = '00000000-0000-4000-8000-000000000000';

    for (const action of ['approve', 'reject', 'suspend']) {
      const response = await request(ctx.app)
        .post(`/v1/admin/partners/${missing}/${action}`)
        .set(actor.header)
        .send({ reason: 'missing partner' });
      expect(response.status, action).toBe(404);
    }
  });
});
