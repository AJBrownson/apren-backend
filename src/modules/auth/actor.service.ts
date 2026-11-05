import type { PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import type { AccessTokenClaims, Actor } from './auth.types.js';

/**
 * Turns verified claims into a database actor (ARCHITECTURE.md 8). The role comes
 * from `app_metadata` only; the row must exist and be active. Every rejection is a
 * 403 with a machine-readable reason, never a message the client should parse.
 */
export class ActorService {
  constructor(private readonly prisma: PrismaClient) {}

  async resolve(claims: AccessTokenClaims): Promise<Actor> {
    const role = claims.claimRole;
    if (role === null) {
      throw new AppError('FORBIDDEN', 403, { reason: 'role_missing' });
    }

    if (role === 'guest') {
      const guest = await this.prisma.guest.findUnique({
        where: { authUserId: claims.subject },
      });
      if (guest === null) {
        throw new AppError('FORBIDDEN', 403, { reason: 'actor_not_found' });
      }
      if (guest.deletedAt !== null) {
        throw new AppError('FORBIDDEN', 403, { reason: 'deleted' });
      }
      return { role, apiRole: 'guest', claims, guest };
    }

    if (role === 'admin') {
      const admin = await this.prisma.admin.findUnique({
        where: { authUserId: claims.subject },
      });
      if (admin === null) {
        throw new AppError('FORBIDDEN', 403, { reason: 'actor_not_found' });
      }
      if (!admin.isActive) {
        throw new AppError('FORBIDDEN', 403, { reason: 'inactive' });
      }
      return { role, apiRole: 'admin', claims, admin };
    }

    const staff = await this.prisma.partnerStaff.findUnique({
      where: { authUserId: claims.subject },
      include: { partner: true },
    });
    if (staff === null) {
      throw new AppError('FORBIDDEN', 403, { reason: 'actor_not_found' });
    }
    if (!staff.isActive) {
      throw new AppError('FORBIDDEN', 403, { reason: 'inactive' });
    }
    if (staff.partner.status === 'SUSPENDED') {
      throw new AppError('FORBIDDEN', 403, { reason: 'partner_suspended' });
    }
    return { role, apiRole: 'partner', claims, staff };
  }
}
