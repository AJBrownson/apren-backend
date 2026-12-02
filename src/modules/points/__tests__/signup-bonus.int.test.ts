import { describe, expect, it } from 'vitest';
import { guest, setSettings } from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import { expectBalanceConsistent } from '../../../../test/helpers/points.js';

const ctx = createTestContext();

describe('signup bonus', () => {
  it('grants once under parallel calls', async () => {
    const { guest: row } = await guest({ verified: true, points: 0 });

    const results = await Promise.all(
      Array.from({ length: 5 }, () => ctx.services.points.grantSignupBonus(row.id)),
    );

    expect(results.filter((result) => result.granted)).toHaveLength(1);
    expect(await ctx.prisma.pointsLedger.count()).toBe(1);

    const stored = await ctx.prisma.guest.findUniqueOrThrow({ where: { id: row.id } });
    expect(stored.pointsBalance).toBe(500);
    await expectBalanceConsistent(row.id);

    const ledger = await ctx.prisma.pointsLedger.findFirstOrThrow();
    expect(ledger).toMatchObject({
      reason: 'SIGNUP_BONUS',
      delta: 500,
      pointValueKobo: 100n,
      idempotencyKey: `signup:${row.id}`,
    });
  });

  it('refuses to grant the signup bonus before email verification', async () => {
    const { guest: unverifiedGuest } = await guest({ verified: false, points: 0 });

    const beforeVerify = await ctx.services.points.grantSignupBonus(unverifiedGuest.id);
    expect(beforeVerify).toEqual({ granted: false, points: 0 });
    expect(await ctx.prisma.pointsLedger.count()).toBe(0);
    await expectBalanceConsistent(unverifiedGuest.id);

    await ctx.prisma.guest.update({
      where: { id: unverifiedGuest.id },
      data: { emailVerifiedAt: new Date() },
    });

    const afterVerify = await ctx.services.points.grantSignupBonus(unverifiedGuest.id);
    expect(afterVerify).toEqual({ granted: true, points: 500 });
    await expectBalanceConsistent(unverifiedGuest.id);
  });

  it('uses the configured amount', async () => {
    await setSettings({ signupBonusPoints: 120 });
    const { guest: row } = await guest({ verified: true });

    const result = await ctx.services.points.grantSignupBonus(row.id);

    expect(result).toEqual({ granted: true, points: 120 });
    await expectBalanceConsistent(row.id);
  });

  it('writes nothing when the bonus is disabled', async () => {
    await setSettings({ signupBonusPoints: 0 });
    const { guest: row } = await guest({ verified: true });

    const result = await ctx.services.points.grantSignupBonus(row.id);

    expect(result).toEqual({ granted: false, points: 0 });
    expect(await ctx.prisma.pointsLedger.count()).toBe(0);
    expect(
      (await ctx.prisma.guest.findUniqueOrThrow({ where: { id: row.id } })).pointsBalance,
    ).toBe(0);
  });

  it('surfaces unexpected database errors instead of swallowing them', async () => {
    await expect(
      ctx.services.points.grantSignupBonus('00000000-0000-4000-8000-000000000000'),
    ).rejects.toBeTruthy();
    expect(await ctx.prisma.pointsLedger.count()).toBe(0);
  });
});
