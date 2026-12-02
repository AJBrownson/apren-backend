import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { guest } from '../../../test/factories/index.js';
import { createTestContext } from '../../../test/helpers/app.js';
import { expectBalanceConsistent } from '../../../test/helpers/points.js';
import { createJobDefinitions } from '../definitions.js';

const ctx = createTestContext();

function pointsBalanceCheckJob() {
  const definitions = createJobDefinitions({
    prisma: ctx.prisma,
    providers: ctx.providers,
    audit: ctx.services.audit,
    model: 'test-model',
  });
  const job = definitions.find((definition) => definition.name === 'points-balance-check');
  if (job === undefined) {
    throw new Error('points-balance-check is not registered');
  }
  return job;
}

describe('points-balance-check job', () => {
  it('succeeds silently when all guests match their ledger sum', async () => {
    const { guest: g1 } = await guest({ verified: true });
    await ctx.services.points.grantSignupBonus(g1.id);
    await expectBalanceConsistent(g1.id);

    const job = pointsBalanceCheckJob();
    await job.handler({});

    const driftAudits = await ctx.prisma.auditLog.findMany({
      where: { action: 'points.drift_detected', entityId: g1.id },
    });
    expect(driftAudits).toHaveLength(0);
  });

  it('detects drift between Guest.pointsBalance and PointsLedger and writes an audit alert', async () => {
    const { guest: g } = await guest({ verified: true, points: 500 });
    await ctx.prisma.pointsLedger.create({
      data: {
        guestId: g.id,
        delta: 300,
        reason: 'SIGNUP_BONUS',
        pointValueKobo: 100n,
        idempotencyKey: `drift-test:${randomUUID()}`,
      },
    });

    const job = pointsBalanceCheckJob();
    await job.handler({});

    const driftAudits = await ctx.prisma.auditLog.findMany({
      where: { action: 'points.drift_detected', entityId: g.id },
    });
    expect(driftAudits).toHaveLength(1);
    expect(driftAudits[0]?.actorType).toBe('SYSTEM');
    expect(driftAudits[0]?.diff).toMatchObject({
      cachedBalance: 500,
      ledgerSum: 300,
      delta: 200,
    });
  });
});
