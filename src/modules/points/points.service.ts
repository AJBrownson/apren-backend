import type { PrismaClient } from '../../generated/prisma/client.js';
import { isUniqueViolation } from '../../lib/prisma-errors.js';
import type { SettingsService } from '../settings/settings.service.js';

export interface SignupBonusResult {
  readonly granted: boolean;
  readonly points: number;
}

/**
 * Points module. Phase 1 only owns the signup bonus; spending, earning and refunds
 * land in Phase 5. `PointsLedger` is append only and `Guest.pointsBalance` moves in
 * the same transaction (AGENTS.md rule 10).
 */
export class PointsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly settings: SettingsService,
  ) {}

  /**
   * Grants the signup bonus once per guest. `idempotencyKey = signup:{guestId}` makes
   * parallel calls safe: the loser hits the unique constraint and the balance
   * increment rolls back with it.
   */
  async grantSignupBonus(guestId: string): Promise<SignupBonusResult> {
    const points = await this.settings.get('signupBonusPoints');
    if (points <= 0) {
      return { granted: false, points: 0 };
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.pointsLedger.create({
          data: {
            guestId,
            delta: points,
            reason: 'SIGNUP_BONUS',
            idempotencyKey: `signup:${guestId}`,
            note: 'Signup bonus',
          },
        });
        await tx.guest.update({
          where: { id: guestId },
          data: { pointsBalance: { increment: points } },
        });
      });
      return { granted: true, points };
    } catch (error) {
      if (isUniqueViolation(error)) {
        return { granted: false, points };
      }
      throw error;
    }
  }
}
