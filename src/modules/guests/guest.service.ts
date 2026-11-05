import type { Admin, Guest, Partner, PartnerStaff } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { isUniqueViolation } from '../../lib/prisma-errors.js';
import type { Providers } from '../../providers/index.js';
import type { AccessTokenClaims, Actor } from '../auth/auth.types.js';
import type { PointsService } from '../points/points.service.js';
import type { BootstrapInput, GuestProfile, MeResponse, UpdateMeInput } from './guest.schemas.js';

type StaffWithPartner = PartnerStaff & { readonly partner: Partner };

function parseInstant(value: string | null | undefined): Date | null {
  if (value === null || value === undefined) {
    return null;
  }
  const instant = new Date(value);
  return Number.isNaN(instant.getTime()) ? null : instant;
}

export function toGuestProfile(guest: Guest): GuestProfile {
  return {
    role: 'guest',
    id: guest.id,
    email: guest.email,
    fullName: guest.fullName,
    phone: guest.phone,
    preferredLocale: guest.preferredLocale,
    pointsBalance: guest.pointsBalance,
    emailVerifiedAt: guest.emailVerifiedAt?.toISOString() ?? null,
  };
}

export function toPartnerProfile(staff: StaffWithPartner): MeResponse {
  return {
    role: 'partner',
    staffId: staff.id,
    email: staff.email,
    fullName: staff.fullName,
    staffRole: staff.role,
    partner: {
      id: staff.partner.id,
      businessName: staff.partner.businessName,
      status: staff.partner.status,
    },
  };
}

export function toAdminProfile(admin: Admin): MeResponse {
  return {
    role: 'admin',
    id: admin.id,
    email: admin.email,
    fullName: admin.fullName,
    adminRole: admin.role,
  };
}

export interface BootstrapResult {
  readonly guest: Guest;
  readonly created: boolean;
}

/**
 * Guest module: owns the Guest table (ARCHITECTURE.md 4). Bootstrap creates the row,
 * sets the role claim through the Supabase admin provider, and asks the points
 * module for the one-time signup bonus.
 */
export class GuestService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly providers: Providers,
    private readonly points: PointsService,
  ) {}

  async bootstrap(claims: AccessTokenClaims, input: BootstrapInput): Promise<BootstrapResult> {
    // Bootstrap only ever creates guests. Never let it demote a partner or admin by
    // overwriting an existing role claim.
    if (claims.claimRole !== null && claims.claimRole !== 'guest') {
      throw new AppError('FORBIDDEN', 403, { reason: 'role_mismatch' });
    }

    const existing = await this.prisma.guest.findUnique({
      where: { authUserId: claims.subject },
    });

    if (existing !== null) {
      const guest = await this.grantIfEligible(existing);
      await this.ensureRoleClaim(claims.subject);
      return { guest, created: false };
    }

    const user = await this.providers.supabaseAdmin.getUser(claims.subject);
    const email = (user?.email ?? claims.email ?? '').trim().toLowerCase();
    if (email === '') {
      throw new AppError('VALIDATION_ERROR', 400, { reason: 'email_required' });
    }

    const emailVerifiedAt = parseInstant(user?.emailConfirmedAt);

    try {
      const created = await this.prisma.guest.create({
        data: {
          authUserId: claims.subject,
          email,
          fullName: input.fullName,
          phone: input.phone ?? null,
          preferredLocale: input.preferredLocale ?? 'en',
          emailVerifiedAt,
        },
      });

      await this.ensureRoleClaim(claims.subject);
      if (emailVerifiedAt !== null) {
        await this.points.grantSignupBonus(created.id);
      }

      return { guest: await this.findGuest(created.id), created: true };    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error;
      }

      // A parallel bootstrap won the insert. Reuse its row instead of failing.
      const raced = await this.prisma.guest.findUnique({
        where: { authUserId: claims.subject },
      });
      if (raced === null) {
        throw new AppError('CONFLICT', 409, { reason: 'email_in_use' });
      }

      await this.ensureRoleClaim(claims.subject);
      return { guest: await this.grantIfEligible(raced), created: false };
    }
  }

  async getMe(actor: Actor): Promise<MeResponse> {
    if (actor.role === 'guest') {
      return toGuestProfile(await this.refreshVerification(actor.guest));
    }
    if (actor.role === 'admin') {
      return toAdminProfile(actor.admin);
    }
    return toPartnerProfile(actor.staff);
  }

  async updateMe(guestId: string, input: UpdateMeInput): Promise<GuestProfile> {
    const guest = await this.prisma.guest.update({
      where: { id: guestId },
      data: {
        ...(input.fullName === undefined ? {} : { fullName: input.fullName }),
        ...(input.phone === undefined ? {} : { phone: input.phone }),
        ...(input.preferredLocale === undefined
          ? {}
          : { preferredLocale: input.preferredLocale }),
      },
    });
    return toGuestProfile(guest);
  }

  /**
   * Supabase is the source of truth for email verification (ARCHITECTURE.md 7). The
   * check only runs while `emailVerifiedAt` is still null, so it costs at most one
   * Supabase call per guest. A guest who verifies after bootstrap gets the bonus the
   * next time they read their profile.
   */
  async refreshVerification(guest: Guest): Promise<Guest> {
    if (guest.emailVerifiedAt !== null) {
      return guest;
    }

    const user = await this.providers.supabaseAdmin.getUser(guest.authUserId);
    const verifiedAt = parseInstant(user?.emailConfirmedAt);
    if (verifiedAt === null) {
      return guest;
    }

    const updated = await this.prisma.guest.updateMany({
      where: { id: guest.id, emailVerifiedAt: null },
      data: { emailVerifiedAt: verifiedAt },
    });
    if (updated.count === 0) {
      return this.findGuest(guest.id);
    }

    // The guest just became verified: grant the bonus now (ARCHITECTURE.md 7).
    await this.points.grantSignupBonus(guest.id);
    return this.findGuest(guest.id);
  }

  /**
   * Refreshes verification and re-asserts the one-time bonus when the guest is
   * verified. Bootstrap calls this (not profile reads) so a parallel bootstrap that
   * lost the insert race still returns a row with the bonus applied.
   */
  private async grantIfEligible(guest: Guest): Promise<Guest> {
    const synced = await this.refreshVerification(guest);
    if (synced.emailVerifiedAt === null) {
      return synced;
    }
    await this.points.grantSignupBonus(synced.id);
    return this.findGuest(synced.id);
  }

  private async ensureRoleClaim(authUserId: string): Promise<void> {
    const user = await this.providers.supabaseAdmin.getUser(authUserId);
    if (user === null) {
      logger.warn({ authUserId }, 'skipping role claim: Supabase user not found');
      return;
    }
    // Never overwrite a claim: only a user without one gets the guest role here.
    if (user.appMetadata['role'] !== undefined) {
      return;
    }
    await this.providers.supabaseAdmin.setRole(authUserId, 'guest');
  }

  private async findGuest(id: string): Promise<Guest> {
    const guest = await this.prisma.guest.findUnique({ where: { id } });
    if (guest === null) {
      throw new AppError('NOT_FOUND', 404, { reason: 'guest_not_found' });
    }
    return guest;
  }
}
