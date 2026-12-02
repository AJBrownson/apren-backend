import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { AppError } from '../../../lib/errors.js';
import {
  admin,
  diningListing,
  guest,
  setSettings,
  stayListing,
} from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import { expectBalanceConsistent } from '../../../../test/helpers/points.js';
import {
  adminPointsAdjustmentResponseSchema,
  guestPointsOverviewResponseSchema,
  pointsLedgerListResponseSchema,
} from '../points.schemas.js';

const ctx = createTestContext();

async function createBookingFixture(params: {
  readonly guestId: string;
  readonly listingId: string;
  readonly vertical?: 'STAY' | 'DINING' | 'EXPERIENCE';
  readonly subtotalKobo?: bigint;
  readonly cashAmountKobo?: bigint;
  readonly pointValueKobo?: bigint;
}) {
  return ctx.prisma.booking.create({
    data: {
      reference: `7EV-${randomUUID().slice(0, 6).toUpperCase()}`,
      guestId: params.guestId,
      listingId: params.listingId,
      vertical: params.vertical ?? 'STAY',
      status: 'CONFIRMED',
      mode: 'INSTANT',
      subtotalKobo: params.subtotalKobo ?? 4_000_000n,
      pointValueKobo: params.pointValueKobo ?? 100n,
      cashAmountKobo: params.cashAmountKobo ?? 4_000_000n,
      commissionBps: 1500,
      commissionKobo: 600_000n,
      partnerNetKobo: 3_400_000n,
    },
  });
}

describe('PointsService & Points API (Phase 6, ARCHITECTURE.md 7, PRD PT-1 to PT-6)', () => {
  describe('parallel redemptions and non-negative balance invariant (PT-6)', () => {
    it('never drives balance negative under parallel applyPoints calls; one wins and others fail with INSUFFICIENT_POINTS', async () => {
      const { guest: g } = await guest({ verified: true, points: 0 });
      await ctx.services.points.grantSignupBonus(g.id); // +500 points
      await expectBalanceConsistent(g.id);

      // 8 parallel attempts to redeem 400 points with distinct idempotency keys
      const results = await Promise.allSettled(
        Array.from({ length: 8 }, (_, index) =>
          ctx.services.points.applyPoints({
            guestId: g.id,
            points: 400,
            idempotencyKey: `parallel-redeem-${index}`,
          }),
        ),
      );

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(7);
      for (const failure of rejected) {
        expect((failure.reason as AppError).code).toBe('INSUFFICIENT_POINTS');
      }

      const refreshed = await ctx.prisma.guest.findUniqueOrThrow({
        where: { id: g.id },
      });
      expect(refreshed.pointsBalance).toBe(100);
      await expectBalanceConsistent(g.id);
    });

    it('never drives balance negative under parallel dining deposit holds', async () => {
      const { guest: g } = await guest({ verified: true, points: 0 });
      await ctx.services.points.grantSignupBonus(g.id); // +500 points

      const results = await Promise.allSettled(
        Array.from({ length: 6 }, (_, index) =>
          ctx.services.points.holdDeposit({
            guestId: g.id,
            points: 300,
            idempotencyKey: `parallel-deposit-${index}`,
          }),
        ),
      );

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(5);
      for (const failure of rejected) {
        expect((failure.reason as AppError).code).toBe('INSUFFICIENT_POINTS');
      }

      const refreshed = await ctx.prisma.guest.findUniqueOrThrow({
        where: { id: g.id },
      });
      expect(refreshed.pointsBalance).toBe(200);
      await expectBalanceConsistent(g.id);
    });
  });

  describe('applyPoints and releasePoints lifecycle (PT-2)', () => {
    it('holds points at booking creation, is idempotent on repeat calls, and releases full or partial points per tier', async () => {
      const { guest: g } = await guest({ verified: true, points: 0 });
      await setSettings({ signupBonusPoints: 1000, pointValueKobo: 100 });
      await ctx.services.points.grantSignupBonus(g.id);

      const listing = await stayListing({ status: 'APPROVED' });
      const booking = await createBookingFixture({
        guestId: g.id,
        listingId: listing.id,
        pointValueKobo: 100n,
      });

      // 1. Apply 600 points (parallel calls with same bookingId/idempotencyKey apply once)
      const [applyA, applyB] = await Promise.all([
        ctx.services.points.applyPoints({
          guestId: g.id,
          bookingId: booking.id,
          points: 600,
          pointValueKobo: 100n,
        }),
        ctx.services.points.applyPoints({
          guestId: g.id,
          bookingId: booking.id,
          points: 600,
          pointValueKobo: 100n,
        }),
      ]);

      expect([applyA.applied, applyB.applied].filter(Boolean)).toHaveLength(1);
      expect(
        (await ctx.prisma.guest.findUniqueOrThrow({ where: { id: g.id } }))
          .pointsBalance,
      ).toBe(400);
      await expectBalanceConsistent(g.id);

      // 2. Partial release (50% cancellation tier = 300 points)
      const releaseHalf = await ctx.services.points.releasePoints({
        guestId: g.id,
        bookingId: booking.id,
        points: 300,
        idempotencyKey: `booking:${booking.id}:release:tier50`,
      });
      expect(releaseHalf.applied).toBe(true);
      expect(releaseHalf.balance).toBe(700);
      expect(releaseHalf.ledger?.pointValueKobo).toBe(100n);
      await expectBalanceConsistent(g.id);

      // Repeat with same idempotencyKey is a no-op
      const releaseHalfDup = await ctx.services.points.releasePoints({
        guestId: g.id,
        bookingId: booking.id,
        points: 300,
        idempotencyKey: `booking:${booking.id}:release:tier50`,
      });
      expect(releaseHalfDup.applied).toBe(false);
      expect(releaseHalfDup.balance).toBe(700);

      // 3. Releasing more than the remaining 300 applied points is rejected with CONFLICT
      await expect(
        ctx.services.points.releasePoints({
          guestId: g.id,
          bookingId: booking.id,
          points: 301,
          idempotencyKey: `booking:${booking.id}:release:excess`,
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        details: { reason: 'release_exceeds_applied' },
      });

      // 4. Zero-point release is a clean no-op
      const zeroRelease = await ctx.services.points.releasePoints({
        guestId: g.id,
        bookingId: booking.id,
        points: 0,
        idempotencyKey: `booking:${booking.id}:release:zero`,
      });
      expect(zeroRelease.applied).toBe(false);
      expect(zeroRelease.ledger).toBeNull();
      await expectBalanceConsistent(g.id);
    });
  });

  describe('earnOnCompletion and pointValueKobo snapshot (PT-3)', () => {
    it('credits earned points on completion using the booking snapshot even after settings change', async () => {
      const { guest: g } = await guest({ verified: true, points: 0 });
      await setSettings({ pointValueKobo: 100, earnRateBps: 200 });

      const listing = await stayListing({ status: 'APPROVED' });
      // Booking created when pointValueKobo was 100 kobo
      const booking = await createBookingFixture({
        guestId: g.id,
        listingId: listing.id,
        cashAmountKobo: 5_000_000n, // 50,000 NGN
        pointValueKobo: 100n,
      });

      // Admin later changes pointValueKobo setting to 500 kobo
      await setSettings({ pointValueKobo: 500 });

      // Completion still uses the booking's snapshotted 100n -> 1,000 points (not 200)
      const [earnA, earnB] = await Promise.all([
        ctx.services.points.earnOnCompletion({
          guestId: g.id,
          bookingId: booking.id,
          cashAmountKobo: booking.cashAmountKobo,
          pointValueKobo: booking.pointValueKobo,
        }),
        ctx.services.points.earnOnCompletion({
          guestId: g.id,
          bookingId: booking.id,
          cashAmountKobo: booking.cashAmountKobo,
          pointValueKobo: booking.pointValueKobo,
        }),
      ]);

      expect([earnA.granted, earnB.granted].filter(Boolean)).toHaveLength(1);
      expect(earnA.points).toBe(1000);
      expect(earnA.ledger?.pointValueKobo).toBe(100n);
      await expectBalanceConsistent(g.id);

      // Zero-cash booking earns 0 points and writes no ledger row
      const zeroEarn = await ctx.services.points.earnOnCompletion({
        guestId: g.id,
        cashAmountKobo: 0n,
        pointValueKobo: 100n,
        idempotencyKey: 'zero-earn',
      });
      expect(zeroEarn).toEqual({
        granted: false,
        points: 0,
        balance: 1000,
        ledger: null,
      });
      await expectBalanceConsistent(g.id);
    });
  });

  describe('dining deposit hold, return and forfeit (PT-4)', () => {
    it('holds a dining deposit, returns it on attendance when diningPointsRefundOnAttend is true, and respects false', async () => {
      const { guest: g } = await guest({ verified: true, points: 0 });
      await setSettings({
        signupBonusPoints: 600,
        diningPointsRefundOnAttend: true,
      });
      await ctx.services.points.grantSignupBonus(g.id);

      const restaurant = await diningListing({
        status: 'APPROVED',
        reservationPointsCost: 250,
      });
      const booking1 = await createBookingFixture({
        guestId: g.id,
        listingId: restaurant.id,
        vertical: 'DINING',
        subtotalKobo: 0n,
        cashAmountKobo: 0n,
      });

      const held = await ctx.services.points.holdDeposit({
        guestId: g.id,
        bookingId: booking1.id,
        points: 250,
      });
      expect(held.applied).toBe(true);
      expect(held.balance).toBe(350);
      await expectBalanceConsistent(g.id);

      // Repeat hold is idempotent
      const heldDup = await ctx.services.points.holdDeposit({
        guestId: g.id,
        bookingId: booking1.id,
        points: 250,
      });
      expect(heldDup.applied).toBe(false);
      expect(heldDup.balance).toBe(350);

      // Attended -> deposit returned
      const returned = await ctx.services.points.returnDeposit({
        guestId: g.id,
        bookingId: booking1.id,
        points: 250,
        reason: 'ATTENDED',
      });
      expect(returned.applied).toBe(true);
      expect(returned.balance).toBe(600);
      await expectBalanceConsistent(g.id);

      // Forfeiting after return is rejected with deposit_already_returned
      await expect(
        ctx.services.points.forfeitDeposit({
          guestId: g.id,
          bookingId: booking1.id,
          points: 250,
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        details: { reason: 'deposit_already_returned' },
      });

      // Second booking when diningPointsRefundOnAttend is false
      await setSettings({ diningPointsRefundOnAttend: false });
      const booking2 = await createBookingFixture({
        guestId: g.id,
        listingId: restaurant.id,
        vertical: 'DINING',
        subtotalKobo: 0n,
        cashAmountKobo: 0n,
      });

      await ctx.services.points.holdDeposit({
        guestId: g.id,
        bookingId: booking2.id,
        points: 200,
      });
      const notReturnedOnAttend = await ctx.services.points.returnDeposit({
        guestId: g.id,
        bookingId: booking2.id,
        points: 200,
        reason: 'ATTENDED',
      });
      expect(notReturnedOnAttend.applied).toBe(false);
      expect(notReturnedOnAttend.balance).toBe(400);
      await expectBalanceConsistent(g.id);
    });

    it('forfeits a held deposit on no-show or late cancel without altering balance or double-deducting', async () => {
      const { guest: g } = await guest({ verified: true, points: 0 });
      await ctx.services.points.grantSignupBonus(g.id); // 500

      const restaurant = await diningListing({ status: 'APPROVED' });
      const booking = await createBookingFixture({
        guestId: g.id,
        listingId: restaurant.id,
        vertical: 'DINING',
        subtotalKobo: 0n,
        cashAmountKobo: 0n,
      });

      await ctx.services.points.holdDeposit({
        guestId: g.id,
        bookingId: booking.id,
        points: 150,
      });
      expect(
        (await ctx.prisma.guest.findUniqueOrThrow({ where: { id: g.id } }))
          .pointsBalance,
      ).toBe(350);

      const forfeited = await ctx.services.points.forfeitDeposit({
        guestId: g.id,
        bookingId: booking.id,
        points: 150,
      });
      expect(forfeited).toEqual({
        forfeited: true,
        points: 150,
        balance: 350,
      });
      await expectBalanceConsistent(g.id);
    });
  });

  describe('caller-provided transactions', () => {
    it('rolls back both PointsLedger and Guest.pointsBalance when the caller transaction aborts', async () => {
      const { guest: g } = await guest({ verified: true, points: 0 });
      await ctx.services.points.grantSignupBonus(g.id); // 500

      await expect(
        ctx.prisma.$transaction(async (tx) => {
          await ctx.services.points.applyPoints(
            {
              guestId: g.id,
              points: 300,
              idempotencyKey: 'rolled-back-apply',
            },
            tx,
          );
          throw new Error('simulated booking failure after points hold');
        }),
      ).rejects.toThrow(/simulated booking failure/);

      const refreshed = await ctx.prisma.guest.findUniqueOrThrow({
        where: { id: g.id },
      });
      expect(refreshed.pointsBalance).toBe(500);
      expect(
        await ctx.prisma.pointsLedger.findUnique({
          where: { idempotencyKey: 'rolled-back-apply' },
        }),
      ).toBeNull();
      await expectBalanceConsistent(g.id);
    });
  });

  describe('GET /v1/points and GET /v1/points/ledger (PT-1)', () => {
    it('returns the guest balance, pointValueKobo, balanceValueKobo, rules and paginated ledger history', async () => {
      const { guest: g, actor: guestActor } = await guest({
        verified: true,
        points: 0,
      });
      await setSettings({
        signupBonusPoints: 500,
        pointValueKobo: 150,
        earnRateBps: 250,
      });
      await ctx.services.points.grantSignupBonus(g.id); // +500
      await ctx.services.points.applyPoints({
        guestId: g.id,
        points: 120,
        idempotencyKey: 'ledger-test-apply',
      }); // -120 => 380
      await ctx.services.points.releasePoints({
        guestId: g.id,
        points: 50,
        idempotencyKey: 'ledger-test-release',
      }); // +50 => 430

      // 1. GET /v1/points
      const overviewRes = await request(ctx.app)
        .get('/v1/points')
        .set(guestActor.header);
      expect(overviewRes.status).toBe(200);
      const overview = guestPointsOverviewResponseSchema.parse(
        overviewRes.body,
      ).data;
      expect(overview).toEqual({
        guestId: g.id,
        pointsBalance: 430,
        pointValueKobo: 150,
        balanceValueKobo: 64_500,
        rules: {
          pointValueKobo: 150,
          signupBonusPoints: 500,
          earnRateBps: 250,
          defaultMaxPointsPercent: 20,
          minCashKobo: 10_000,
          diningPointsRefundOnAttend: true,
        },
      });

      // 2. GET /v1/points/ledger with pagination (limit=2 then page 2)
      const page1Res = await request(ctx.app)
        .get('/v1/points/ledger?limit=2')
        .set(guestActor.header);
      expect(page1Res.status).toBe(200);
      const page1 = pointsLedgerListResponseSchema.parse(page1Res.body);
      expect(page1.data).toHaveLength(2);
      expect(page1.nextCursor).not.toBeNull();

      const page2Res = await request(ctx.app)
        .get('/v1/points/ledger')
        .query({ limit: 2, cursor: page1.nextCursor })
        .set(guestActor.header);
      expect(page2Res.status).toBe(200);
      const page2 = pointsLedgerListResponseSchema.parse(page2Res.body);
      expect(page2.data).toHaveLength(1);
      expect(page2.nextCursor).toBeNull();

      // All 3 ledger entries accounted for across pages
      const reasons = [...page1.data, ...page2.data].map((item) => item.reason);
      expect(reasons).toEqual([
        'POINTS_RELEASED',
        'POINTS_APPLIED',
        'SIGNUP_BONUS',
      ]);

      // 3. Filter by reason
      const bonusOnlyRes = await request(ctx.app)
        .get('/v1/points/ledger?reason=SIGNUP_BONUS')
        .set(guestActor.header);
      expect(bonusOnlyRes.status).toBe(200);
      expect(bonusOnlyRes.body.data).toHaveLength(1);
      expect(bonusOnlyRes.body.data[0]?.delta).toBe(500);

      // 4. Rejects malformed cursor
      const badCursorRes = await request(ctx.app)
        .get('/v1/points/ledger?cursor=not-a-valid-cursor')
        .set(guestActor.header);
      expect(badCursorRes.status).toBe(400);
      expect(badCursorRes.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('POST /v1/admin/guests/:id/points-adjustment (PT-5, PT-6)', () => {
    it('allows SUPER/FINANCE/SUPPORT admins to credit and debit points, writes AuditLog, and blocks negative balances or REVIEWER role', async () => {
      const { guest: g } = await guest({ verified: true, points: 0 });
      const { admin: superAdmin, actor: superActor } = await admin({
        role: 'SUPER',
      });
      const { actor: supportActor } = await admin({ role: 'SUPPORT' });
      const { actor: reviewerActor } = await admin({ role: 'REVIEWER' });

      // 1. Credit +400 points with Idempotency-Key header
      const creditRes = await request(ctx.app)
        .post(`/v1/admin/guests/${g.id}/points-adjustment`)
        .set(superActor.header)
        .set('Idempotency-Key', 'admin-adj-1')
        .send({ delta: 400, note: 'Goodwill credit for service delay' });

      expect(creditRes.status).toBe(200);
      const creditData = adminPointsAdjustmentResponseSchema.parse(
        creditRes.body,
      ).data;
      expect(creditData.pointsBalance).toBe(400);
      expect(creditData.ledgerEntry).toMatchObject({
        guestId: g.id,
        delta: 400,
        reason: 'ADMIN_ADJUSTMENT',
        idempotencyKey: 'admin-adj-1',
        note: 'Goodwill credit for service delay',
        createdByAdminId: superAdmin.id,
      });

      // Repeat with same Idempotency-Key returns same entry without double-crediting
      const creditDupRes = await request(ctx.app)
        .post(`/v1/admin/guests/${g.id}/points-adjustment`)
        .set(superActor.header)
        .set('Idempotency-Key', 'admin-adj-1')
        .send({ delta: 400, note: 'Goodwill credit for service delay' });
      expect(creditDupRes.status).toBe(200);
      expect(creditDupRes.body.data.pointsBalance).toBe(400);

      // 2. SUPPORT admin can debit -150 points
      const debitRes = await request(ctx.app)
        .post(`/v1/admin/guests/${g.id}/points-adjustment`)
        .set(supportActor.header)
        .send({ delta: -150, note: 'Reversal of duplicate promo credit' });
      expect(debitRes.status).toBe(200);
      expect(debitRes.body.data.pointsBalance).toBe(250);
      await expectBalanceConsistent(g.id);

      // 3. Rejects debit that would drive balance below 0 (INSUFFICIENT_POINTS)
      const overDebitRes = await request(ctx.app)
        .post(`/v1/admin/guests/${g.id}/points-adjustment`)
        .set(superActor.header)
        .send({ delta: -300, note: 'Attempt to over-debit guest balance' });
      expect(overDebitRes.status).toBe(409);
      expect(overDebitRes.body.error.code).toBe('INSUFFICIENT_POINTS');
      await expectBalanceConsistent(g.id);

      // 4. REVIEWER admin role is rejected with 403 wrong_admin_role
      const reviewerRes = await request(ctx.app)
        .post(`/v1/admin/guests/${g.id}/points-adjustment`)
        .set(reviewerActor.header)
        .send({ delta: 50, note: 'Reviewer should not adjust points' });
      expect(reviewerRes.status).toBe(403);
      expect(reviewerRes.body.error).toMatchObject({
        code: 'FORBIDDEN',
        details: { reason: 'wrong_admin_role' },
      });

      // 5. Unknown guest ID returns 404 NOT_FOUND
      const unknownGuestRes = await request(ctx.app)
        .post(`/v1/admin/guests/${randomUUID()}/points-adjustment`)
        .set(superActor.header)
        .send({ delta: 50, note: 'Unknown guest adjustment' });
      expect(unknownGuestRes.status).toBe(404);
      expect(unknownGuestRes.body.error).toMatchObject({
        code: 'NOT_FOUND',
        details: { reason: 'guest_not_found' },
      });

      // 6. Verify AuditLog rows were written for the two applied adjustments
      const auditLogs = await ctx.prisma.auditLog.findMany({
        where: { action: 'points.adjusted', entityId: g.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(auditLogs).toHaveLength(2);
      expect(auditLogs[0]?.diff).toMatchObject({
        delta: 400,
        beforeBalance: 0,
        afterBalance: 400,
      });
      expect(auditLogs[1]?.diff).toMatchObject({
        delta: -150,
        beforeBalance: 400,
        afterBalance: 250,
      });
    });

    it('validates input edge cases, zero-point deposit operations, and idempotency key conflicts', async () => {
      const { guest: g } = await guest({ verified: true, points: 0 });
      const { guest: otherGuest } = await guest({ verified: true, points: 0 });
      const { actor: superActor } = await admin({ role: 'SUPER' });

      // Invalid points amounts and missing idempotency keys
      await expect(
        ctx.services.points.applyPoints({ guestId: g.id, points: 0, idempotencyKey: 'zero' }),
      ).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        details: { reason: 'invalid_points_amount' },
      });

      await expect(
        ctx.services.points.applyPoints({ guestId: g.id, points: 100 }),
      ).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        details: { reason: 'idempotency_key_required' },
      });

      await expect(
        ctx.services.points.releasePoints({ guestId: g.id, points: -5, idempotencyKey: 'neg' }),
      ).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        details: { reason: 'invalid_points_amount' },
      });

      await expect(
        ctx.services.points.releasePoints({ guestId: g.id, points: 10, idempotencyKey: '   ' }),
      ).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        details: { reason: 'idempotency_key_required' },
      });

      await expect(
        ctx.services.points.earnOnCompletion({
          guestId: g.id,
          cashAmountKobo: 100_000n,
          pointValueKobo: 0n,
          idempotencyKey: 'bad-pv',
        }),
      ).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        details: { reason: 'invalid_point_value' },
      });

      // Zero-point deposit hold and return
      const zeroHold = await ctx.services.points.holdDeposit({
        guestId: g.id,
        points: 0,
      });
      expect(zeroHold).toEqual({
        applied: false,
        points: 0,
        balance: 0,
        ledger: null,
      });

      const zeroReturn = await ctx.services.points.returnDeposit({
        guestId: g.id,
        points: 0,
        reason: 'CANCELLED',
      });
      expect(zeroReturn).toEqual({
        applied: false,
        points: 0,
        balance: 0,
        ledger: null,
      });

      // Deposit return idempotency and excess return guard
      await ctx.services.points.grantSignupBonus(g.id); // +500
      const restaurant = await diningListing({ status: 'APPROVED' });
      const booking = await createBookingFixture({
        guestId: g.id,
        listingId: restaurant.id,
        vertical: 'DINING',
        subtotalKobo: 0n,
        cashAmountKobo: 0n,
      });

      await ctx.services.points.holdDeposit({
        guestId: g.id,
        bookingId: booking.id,
        points: 100,
      });
      await expect(
        ctx.services.points.returnDeposit({
          guestId: g.id,
          bookingId: booking.id,
          points: 150,
          reason: 'DECLINED',
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        details: { reason: 'return_exceeds_held' },
      });

      const ret1 = await ctx.services.points.returnDeposit({
        guestId: g.id,
        bookingId: booking.id,
        points: 100,
        reason: 'DECLINED',
      });
      const ret2 = await ctx.services.points.returnDeposit({
        guestId: g.id,
        bookingId: booking.id,
        points: 100,
        reason: 'DECLINED',
      });
      expect(ret1.applied).toBe(true);
      expect(ret2.applied).toBe(false);

      // Admin adjustment with a key already used by another guest is 409 idempotency_key_conflict
      const conflictRes = await request(ctx.app)
        .post(`/v1/admin/guests/${otherGuest.id}/points-adjustment`)
        .set(superActor.header)
        .set('Idempotency-Key', `signup:${g.id}`)
        .send({ delta: 50, note: 'Conflicting key test' });
      expect(conflictRes.status).toBe(409);
      expect(conflictRes.body.error.details.reason).toBe('idempotency_key_conflict');

      // Overview for unknown guest throws NOT_FOUND
      await expect(
        ctx.services.points.getGuestPointsOverview(randomUUID()),
      ).rejects.toMatchObject({
        code: 'NOT_FOUND',
        details: { reason: 'guest_not_found' },
      });
    });
  });
});
