import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { FakePaystack } from '../../../../src/providers/paystack/paystack.fake.js';
import { partner, partnerStaff } from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import { bankDetailsResponseSchema } from '../partners.schemas.js';

const ctx = createTestContext();
const paystack = ctx.providers.paystack as FakePaystack;

const ACCOUNT_NUMBER = '0123456789';

beforeEach(() => {
  paystack.reset();
});

describe('POST /v1/partner/bank-details', () => {
  it('resolves the account, creates one subaccount and stores only the last four digits', async () => {
    const { partner: business, actor } = await partnerStaff({
      partnerStatus: 'PENDING_REVIEW',
    });
    paystack.setResolvedAccountName(ACCOUNT_NUMBER, 'ADA OBI');

    const response = await request(ctx.app)
      .post('/v1/partner/bank-details')
      .set(actor.header)
      .send({ bankCode: '058', accountNumber: ACCOUNT_NUMBER });

    expect(response.status).toBe(200);
    expect(bankDetailsResponseSchema.parse(response.body).data).toEqual({
      bankCode: '058',
      bankAccountLast4: '6789',
      bankAccountName: 'ADA OBI',
      subaccountCode: 'ACCT_test_1',
    });

    expect(paystack.subaccountsCreated).toHaveLength(1);
    expect(paystack.subaccountsCreated[0]).toMatchObject({
      businessName: business.businessName,
      bankCode: '058',
      accountNumber: ACCOUNT_NUMBER,
      percentageCharge: 0,
    });

    const stored = await ctx.prisma.partner.findUniqueOrThrow({ where: { id: business.id } });
    expect(stored).toMatchObject({
      bankCode: '058',
      bankAccountLast4: '6789',
      bankAccountName: 'ADA OBI',
      paystackSubaccountCode: 'ACCT_test_1',
    });

    // The full number is nowhere in the row or the audit trail.
    expect(JSON.stringify(stored)).not.toContain(ACCOUNT_NUMBER);
    const audits = await ctx.prisma.auditLog.findMany({
      where: { entityId: business.id },
    });
    expect(audits.length).toBeGreaterThan(0);
    expect(JSON.stringify(audits)).not.toContain(ACCOUNT_NUMBER);

    const audit = audits.find((row) => row.action === 'partner.bank_details_updated');
    expect(audit).toBeDefined();
    expect(audit?.diff).toMatchObject({ bankCode: '058', bankAccountLast4: '6789' });
  });

  it('updates the same subaccount when the details change before approval', async () => {
    const { partner: business, actor } = await partnerStaff({
      partnerStatus: 'PENDING_REVIEW',
    });

    await request(ctx.app)
      .post('/v1/partner/bank-details')
      .set(actor.header)
      .send({ bankCode: '058', accountNumber: ACCOUNT_NUMBER });
    const second = await request(ctx.app)
      .post('/v1/partner/bank-details')
      .set(actor.header)
      .send({ bankCode: '044', accountNumber: '1111222233' });

    expect(second.status).toBe(200);
    expect(paystack.subaccountsCreated).toHaveLength(1);
    expect(paystack.subaccountUpdates).toHaveLength(1);
    expect(paystack.subaccountUpdates[0]).toMatchObject({
      subaccountCode: 'ACCT_test_1',
      input: { bankCode: '044', accountNumber: '1111222233' },
    });

    const stored = await ctx.prisma.partner.findUniqueOrThrow({ where: { id: business.id } });
    expect(stored).toMatchObject({
      bankCode: '044',
      bankAccountLast4: '2233',
      paystackSubaccountCode: 'ACCT_test_1',
    });
  });

  it('locks bank details once the partner is verified', async () => {
    const { partner: business, actor } = await partnerStaff({
      partnerStatus: 'VERIFIED',
    });
    await ctx.prisma.partner.update({
      where: { id: business.id },
      data: { paystackSubaccountCode: 'ACCT_test_locked' },
    });

    const response = await request(ctx.app)
      .post('/v1/partner/bank-details')
      .set(actor.header)
      .send({ bankCode: '058', accountNumber: ACCOUNT_NUMBER });

    expect(response.status).toBe(409);
    expect(response.body.error).toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'bank_details_locked' },
    });
    expect(paystack.subaccountsCreated).toHaveLength(0);
    expect(paystack.subaccountUpdates).toHaveLength(0);
  });

  it('rejects an account number that is not ten digits before calling Paystack', async () => {
    const { actor } = await partnerStaff({ partnerStatus: 'PENDING_REVIEW' });

    const response = await request(ctx.app)
      .post('/v1/partner/bank-details')
      .set(actor.header)
      .send({ bankCode: '058', accountNumber: '012345678' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(paystack.subaccountsCreated).toHaveLength(0);
  });

  it('rejects a bank code that is not numeric', async () => {
    const { actor } = await partnerStaff({ partnerStatus: 'PENDING_REVIEW' });

    const response = await request(ctx.app)
      .post('/v1/partner/bank-details')
      .set(actor.header)
      .send({ bankCode: 'GTB', accountNumber: ACCOUNT_NUMBER });

    expect(response.status).toBe(400);
  });

  it('turns a Paystack resolution failure into a validation error', async () => {
    const { actor } = await partnerStaff({ partnerStatus: 'PENDING_REVIEW' });
    paystack.setResolveFailure(new Error('Could not resolve account name'));

    const response = await request(ctx.app)
      .post('/v1/partner/bank-details')
      .set(actor.header)
      .send({ bankCode: '058', accountNumber: ACCOUNT_NUMBER });

    expect(response.status).toBe(400);
    expect(response.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { reason: 'account_resolution_failed' },
    });
    expect(paystack.subaccountsCreated).toHaveLength(0);
    expect(JSON.stringify(response.body)).not.toContain(ACCOUNT_NUMBER);
  });

  it('lets a manager save and rejects front desk', async () => {
    const manager = await partnerStaff({
      partnerStatus: 'PENDING_REVIEW',
      staffRole: 'MANAGER',
    });
    const frontDesk = await partnerStaff({
      partnerStatus: 'PENDING_REVIEW',
      staffRole: 'FRONT_DESK',
    });

    const allowed = await request(ctx.app)
      .post('/v1/partner/bank-details')
      .set(manager.actor.header)
      .send({ bankCode: '058', accountNumber: ACCOUNT_NUMBER });
    const denied = await request(ctx.app)
      .post('/v1/partner/bank-details')
      .set(frontDesk.actor.header)
      .send({ bankCode: '058', accountNumber: ACCOUNT_NUMBER });

    expect(allowed.status).toBe(200);
    expect(denied.status).toBe(403);
    expect(denied.body.error.details).toMatchObject({ reason: 'wrong_staff_role' });
  });

  it('moves a rejected partner back to review when bank details are resubmitted', async () => {
    const { partner: business, actor } = await partnerStaff({ partnerStatus: 'REJECTED' });
    await ctx.prisma.partner.update({
      where: { id: business.id },
      data: { rejectionReason: 'Account name does not match the business name' },
    });

    const response = await request(ctx.app)
      .post('/v1/partner/bank-details')
      .set(actor.header)
      .send({ bankCode: '058', accountNumber: ACCOUNT_NUMBER });

    expect(response.status).toBe(200);
    const stored = await ctx.prisma.partner.findUniqueOrThrow({ where: { id: business.id } });
    expect(stored.status).toBe('PENDING_REVIEW');
    expect(stored.rejectionReason).toBeNull();
    expect(
      await ctx.prisma.auditLog.count({
        where: { action: 'partner.resubmitted', entityId: business.id },
      }),
    ).toBe(1);
  });
});

describe('GET /v1/partner/banks', () => {
  it('lists the banks from the provider', async () => {
    const { actor } = await partnerStaff();

    const response = await request(ctx.app).get('/v1/partner/banks').set(actor.header);

    expect(response.status).toBe(200);
    const banks = response.body.data as Array<{ name: string; code: string }>;
    expect(banks).toContainEqual({ name: 'Guaranty Trust Bank', code: '058' });
  });

  it('is available to every active partner-side login', async () => {
    const { actor } = await partnerStaff({ staffRole: 'FRONT_DESK' });

    const response = await request(ctx.app).get('/v1/partner/banks').set(actor.header);

    expect(response.status).toBe(200);
  });

  it('ignores a partner row that is not the caller', async () => {
    await partner({ status: 'VERIFIED', businessName: 'Unrelated' });
    const { actor } = await partnerStaff();

    const response = await request(ctx.app).get('/v1/partner/banks').set(actor.header);

    expect(response.status).toBe(200);
  });
});
