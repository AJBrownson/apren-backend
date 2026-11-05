import type {
  Partner,
  PartnerStaff,
  Prisma,
  PrismaClient,
} from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { buildPage, decodeCursor, parseLimit } from '../../lib/pagination.js';
import { isUniqueViolation } from '../../lib/prisma-errors.js';
import { clock } from '../../lib/time.js';
import type { Bank } from '../../providers/paystack/paystack.provider.js';
import { SupabaseEmailInUseError } from '../../providers/supabase/supabase-admin.provider.js';
import type { Providers } from '../../providers/index.js';
import type { AuditContext, AuditService } from '../admin/audit.service.js';
import type { AccessTokenClaims, AdminActor, PartnerActor } from '../auth/auth.types.js';
import type {
  AdminPartnerDetailDto,
  AdminPartnerSummaryDto,
  BankDetailsInput,
  CreateStaffInput,
  ListPartnersQuery,
  PartnerProfileDto,
  RegisterPartnerInput,
  StaffMemberDto,
  UpdatePartnerProfileInput,
  UpdateStaffInput,
} from './partners.schemas.js';

type PartnerWithStaff = Partner & { readonly staff: PartnerStaff[] };

function toStaffDto(staff: PartnerStaff): StaffMemberDto {
  return {
    id: staff.id,
    email: staff.email,
    fullName: staff.fullName,
    role: staff.role,
    isActive: staff.isActive,
    createdAt: staff.createdAt.toISOString(),
  };
}

function toProfile(partner: Partner, staff: PartnerStaff): PartnerProfileDto {
  return {
    role: 'partner',
    partner: {
      id: partner.id,
      businessName: partner.businessName,
      contactEmail: partner.contactEmail,
      contactPhone: partner.contactPhone,
      status: partner.status,
      bankCode: partner.bankCode,
      bankAccountLast4: partner.bankAccountLast4,
      bankAccountName: partner.bankAccountName,
      subaccountCode: partner.paystackSubaccountCode,
      verifiedAt: partner.verifiedAt?.toISOString() ?? null,
      rejectionReason: partner.rejectionReason,
      createdAt: partner.createdAt.toISOString(),
    },
    staff: {
      id: staff.id,
      email: staff.email,
      fullName: staff.fullName,
      role: staff.role,
    },
  };
}

function toAdminSummary(partner: Partner): AdminPartnerSummaryDto {
  return {
    id: partner.id,
    businessName: partner.businessName,
    contactEmail: partner.contactEmail,
    contactPhone: partner.contactPhone,
    status: partner.status,
    bankCode: partner.bankCode,
    bankAccountLast4: partner.bankAccountLast4,
    bankAccountName: partner.bankAccountName,
    paystackSubaccountCode: partner.paystackSubaccountCode,
    verifiedAt: partner.verifiedAt?.toISOString() ?? null,
    rejectionReason: partner.rejectionReason,
    createdAt: partner.createdAt.toISOString(),
  };
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Partner module: owns Partner and PartnerStaff (ARCHITECTURE.md 4). Admin review
 * routes call into this service so only one module writes those tables.
 *
 * Bank details: Paystack needs the full account number to create a settlement
 * subaccount, and the platform must never store it. The subaccount is therefore
 * created while the number is in hand (on save) and approval only verifies that it
 * exists. Re-saving before approval updates the same subaccount.
 */
export class PartnersService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly providers: Providers,
    private readonly audit: AuditService,
  ) {}

  async register(
    claims: AccessTokenClaims,
    input: RegisterPartnerInput,
  ): Promise<{ profile: PartnerProfileDto; created: boolean }> {
    if (claims.claimRole === 'admin') {
      throw new AppError('FORBIDDEN', 403, { reason: 'role_mismatch' });
    }

    const existing = await this.prisma.partnerStaff.findUnique({
      where: { authUserId: claims.subject },
      include: { partner: true },
    });

    if (existing !== null) {
      await this.ensureClaim(claims, existing.role === 'OWNER' ? 'partner' : 'partner_staff');
      return { profile: toProfile(existing.partner, existing), created: false };
    }

    const user = await this.providers.supabaseAdmin.getUser(claims.subject);
    const email = (user?.email ?? claims.email ?? '').trim().toLowerCase();
    if (email === '') {
      throw new AppError('VALIDATION_ERROR', 400, { reason: 'email_required' });
    }

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const partner = await tx.partner.create({
          data: {
            businessName: input.businessName,
            contactEmail: input.contactEmail ?? email,
            contactPhone: input.contactPhone ?? null,
            status: 'PENDING_REVIEW',
          },
        });
        const staff = await tx.partnerStaff.create({
          data: {
            partnerId: partner.id,
            authUserId: claims.subject,
            email,
            fullName: input.fullName,
            role: 'OWNER',
          },
        });
        return { partner, staff };
      });

      await this.ensureClaim(claims, 'partner');
      await this.audit.record({
        actor: { role: 'partner', apiRole: 'partner', claims, staff: { ...created.staff, partner: created.partner } },
        action: 'partner.registered',
        entityType: 'Partner',
        entityId: created.partner.id,
        diff: {
          businessName: created.partner.businessName,
          status: created.partner.status,
          ownerEmail: created.staff.email,
        } as Prisma.InputJsonValue,
      });

      return { profile: toProfile(created.partner, created.staff), created: true };
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error;
      }

      // A parallel registration won the insert. Reuse its rows.
      const raced = await this.prisma.partnerStaff.findUnique({
        where: { authUserId: claims.subject },
        include: { partner: true },
      });
      if (raced === null) {
        throw new AppError('CONFLICT', 409, { reason: 'partner_already_registered' });
      }
      await this.ensureClaim(claims, raced.role === 'OWNER' ? 'partner' : 'partner_staff');
      return { profile: toProfile(raced.partner, raced), created: false };
    }
  }

  getProfile(actor: PartnerActor): PartnerProfileDto {
    return toProfile(actor.staff.partner, actor.staff);
  }

  async updateProfile(
    actor: PartnerActor,
    input: UpdatePartnerProfileInput,
    context: AuditContext = {},
  ): Promise<PartnerProfileDto> {
    const current = actor.staff.partner;
    const resubmitting = current.status === 'REJECTED';

    const partner = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.partner.update({
        where: { id: current.id },
        data: {
          ...(input.businessName === undefined ? {} : { businessName: input.businessName }),
          ...(input.contactEmail === undefined ? {} : { contactEmail: input.contactEmail }),
          ...(input.contactPhone === undefined ? {} : { contactPhone: input.contactPhone }),
          ...(resubmitting ? { status: 'PENDING_REVIEW' as const, rejectionReason: null } : {}),
        },
      });

      await this.audit.record(
        {
          actor,
          action: 'partner.profile_updated',
          entityType: 'Partner',
          entityId: updated.id,
          diff: { changes: input } as Prisma.InputJsonValue,
          context,
        },
        tx,
      );
      if (resubmitting) {
        await this.audit.record(
          {
            actor,
            action: 'partner.resubmitted',
            entityType: 'Partner',
            entityId: updated.id,
            diff: { from: 'REJECTED', to: 'PENDING_REVIEW' },
            context,
          },
          tx,
        );
      }

      return updated;
    });

    return toProfile(partner, actor.staff);
  }

  async saveBankDetails(
    actor: PartnerActor,
    input: BankDetailsInput,
    context: AuditContext = {},
  ): Promise<{
    bankCode: string;
    bankAccountLast4: string;
    bankAccountName: string;
    subaccountCode: string;
  }> {
    const current = actor.staff.partner;
    if (current.paystackSubaccountCode !== null && current.status === 'VERIFIED') {
      throw new AppError('CONFLICT', 409, { reason: 'bank_details_locked' });
    }

    let accountName: string;
    try {
      const resolved = await this.providers.paystack.resolveAccount({
        bankCode: input.bankCode,
        accountNumber: input.accountNumber,
      });
      accountName = resolved.accountName;
    } catch (error) {
      // Never log the request body: it holds the full account number.
      logger.warn(
        { partnerId: current.id, error: errorMessageOf(error) },
        'bank account resolution failed',
      );
      throw new AppError('VALIDATION_ERROR', 400, { reason: 'account_resolution_failed' });
    }

    let subaccountCode = current.paystackSubaccountCode;
    try {
      if (subaccountCode === null) {
        const created = await this.providers.paystack.createSubaccount({
          businessName: current.businessName,
          bankCode: input.bankCode,
          accountNumber: input.accountNumber,
          percentageCharge: 0,
          primaryContactEmail: current.contactEmail,
          primaryContactName: actor.staff.fullName,
          ...(current.contactPhone === null ? {} : { primaryContactPhone: current.contactPhone }),
        });
        subaccountCode = created.subaccountCode;
      } else {
        await this.providers.paystack.updateSubaccount(subaccountCode, {
          businessName: current.businessName,
          bankCode: input.bankCode,
          accountNumber: input.accountNumber,
        });
      }
    } catch (error) {
      logger.error(
        { partnerId: current.id, error: errorMessageOf(error) },
        'paystack subaccount operation failed',
      );
      throw new AppError('INTERNAL_ERROR');
    }

    const last4 = input.accountNumber.slice(-4);
    const resubmitting = current.status === 'REJECTED';

    const partner = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.partner.update({
        where: { id: current.id },
        data: {
          bankCode: input.bankCode,
          bankAccountLast4: last4,
          bankAccountName: accountName,
          paystackSubaccountCode: subaccountCode,
          ...(resubmitting ? { status: 'PENDING_REVIEW' as const, rejectionReason: null } : {}),
        },
      });

      await this.audit.record(
        {
          actor,
          action: 'partner.bank_details_updated',
          entityType: 'Partner',
          entityId: updated.id,
          // Only the masked details: the full number must never reach the audit log.
          diff: {
            bankCode: input.bankCode,
            bankAccountLast4: last4,
            subaccountCode,
            resubmitted: resubmitting,
          } as Prisma.InputJsonValue,
          context,
        },
        tx,
      );
      if (resubmitting) {
        await this.audit.record(
          {
            actor,
            action: 'partner.resubmitted',
            entityType: 'Partner',
            entityId: updated.id,
            diff: { from: 'REJECTED', to: 'PENDING_REVIEW' },
            context,
          },
          tx,
        );
      }

      return updated;
    });

    return {
      bankCode: partner.bankCode ?? input.bankCode,
      bankAccountLast4: last4,
      bankAccountName: accountName,
      subaccountCode: partner.paystackSubaccountCode ?? subaccountCode,
    };
  }

  async listBanks(): Promise<Bank[]> {
    return this.providers.paystack.listBanks();
  }

  async listStaff(actor: PartnerActor): Promise<StaffMemberDto[]> {
    const rows = await this.prisma.partnerStaff.findMany({
      where: { partnerId: actor.staff.partnerId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toStaffDto);
  }

  async inviteStaff(
    actor: PartnerActor,
    input: CreateStaffInput,
    context: AuditContext = {},
  ): Promise<StaffMemberDto> {
    const email = input.email.trim().toLowerCase();

    const duplicate = await this.prisma.partnerStaff.findFirst({
      where: { partnerId: actor.staff.partnerId, email },
    });
    if (duplicate !== null) {
      // Best effort: repair a claim that a previously failed invite never set.
      await this.trySetClaim(duplicate.authUserId, 'partner_staff');
      throw new AppError('CONFLICT', 409, { reason: 'email_in_use' });
    }

    let authUserId: string;
    try {
      const user = await this.providers.supabaseAdmin.createUser({
        email,
        fullName: input.fullName,
      });
      authUserId = user.id;
    } catch (error) {
      if (error instanceof SupabaseEmailInUseError) {
        throw new AppError('CONFLICT', 409, { reason: 'email_in_use' });
      }
      logger.error({ error: errorMessageOf(error) }, 'supabase createUser failed for a staff invite');
      throw new AppError('INTERNAL_ERROR');
    }

    let staff: PartnerStaff;
    try {
      staff = await this.prisma.partnerStaff.create({
        data: {
          partnerId: actor.staff.partnerId,
          authUserId,
          email,
          fullName: input.fullName,
          role: input.role,
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError('CONFLICT', 409, { reason: 'email_in_use' });
      }
      throw error;
    }

    try {
      await this.providers.supabaseAdmin.setRole(authUserId, 'partner_staff');
    } catch (error) {
      logger.error(
        { staffId: staff.id, error: errorMessageOf(error) },
        'failed to set the partner_staff role claim',
      );
      throw new AppError('INTERNAL_ERROR');
    }

    await this.audit.record({
      actor,
      action: 'partner.staff_invited',
      entityType: 'PartnerStaff',
      entityId: staff.id,
      diff: { role: staff.role },
      context,
    });

    return toStaffDto(staff);
  }

  async updateStaff(
    actor: PartnerActor,
    staffId: string,
    input: UpdateStaffInput,
    context: AuditContext = {},
  ): Promise<StaffMemberDto> {
    const staff = await this.findStaffOfPartner(actor.staff.partnerId, staffId);
    await this.assertOwnerRemains(staff, input);

    const updated = await this.prisma.partnerStaff.update({
      where: { id: staff.id },
      data: {
        ...(input.fullName === undefined ? {} : { fullName: input.fullName }),
        ...(input.role === undefined ? {} : { role: input.role }),
        ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
      },
    });

    await this.audit.record({
      actor,
      action: 'partner.staff_updated',
      entityType: 'PartnerStaff',
      entityId: updated.id,
      diff: {
        ...(input.role === undefined ? {} : { fromRole: staff.role, toRole: input.role }),
        ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
        ...(input.fullName === undefined ? {} : { fullNameChanged: true }),
      } as Prisma.InputJsonValue,
      context,
    });

    return toStaffDto(updated);
  }

  async deactivateStaff(
    actor: PartnerActor,
    staffId: string,
    context: AuditContext = {},
  ): Promise<StaffMemberDto> {
    const staff = await this.findStaffOfPartner(actor.staff.partnerId, staffId);
    if (staff.isActive) {
      await this.assertOwnerRemains(staff, { isActive: false });
    }

    const updated = await this.prisma.partnerStaff.update({
      where: { id: staff.id },
      data: { isActive: false },
    });

    await this.audit.record({
      actor,
      action: 'partner.staff_deactivated',
      entityType: 'PartnerStaff',
      entityId: updated.id,
      diff: { role: staff.role },
      context,
    });

    return toStaffDto(updated);
  }

  async listPartners(
    query: ListPartnersQuery,
  ): Promise<{ data: AdminPartnerSummaryDto[]; nextCursor: string | null }> {
    const limit = parseLimit(query.limit);

    let cursor: { readonly k: string; readonly id: string } | null = null;
    if (query.cursor !== undefined && query.cursor !== '') {
      const decoded = decodeCursor(query.cursor);
      if (typeof decoded.k !== 'string' || Number.isNaN(new Date(decoded.k).getTime())) {
        throw new AppError('VALIDATION_ERROR', 400, { parameter: 'cursor' });
      }
      cursor = { k: decoded.k, id: decoded.id };
    }

    const cursorDate = cursor === null ? null : new Date(cursor.k);
    const rows = await this.prisma.partner.findMany({
      where: {
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(cursor === null || cursorDate === null
          ? {}
          : {
              OR: [
                { createdAt: { lt: cursorDate } },
                { createdAt: cursorDate, id: { lt: cursor.id } },
              ],
            }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    const page = buildPage(rows, limit, (row) => ({
      k: row.createdAt.toISOString(),
      id: row.id,
    }));

    return { data: page.data.map(toAdminSummary), nextCursor: page.nextCursor };
  }

  async getPartner(partnerId: string): Promise<AdminPartnerDetailDto> {
    const partner = await this.prisma.partner.findUnique({
      where: { id: partnerId },
      include: { staff: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
    });
    if (partner === null) {
      throw new AppError('NOT_FOUND', 404, { reason: 'partner_not_found' });
    }
    return this.toAdminDetail(partner);
  }

  async approvePartner(
    actor: AdminActor,
    partnerId: string,
    context: AuditContext = {},
  ): Promise<AdminPartnerSummaryDto> {
    const partner = await this.findPartner(partnerId);

    if (partner.status !== 'PENDING_REVIEW' && partner.status !== 'SUSPENDED') {
      throw new AppError('CONFLICT', 409, { reason: 'invalid_status' });
    }
    if (partner.paystackSubaccountCode === null || partner.bankAccountLast4 === null) {
      throw new AppError('SUBACCOUNT_MISSING', 409);
    }

    const from = partner.status;
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.partner.update({
        where: { id: partner.id },
        data: {
          status: 'VERIFIED',
          verifiedAt: clock.now(),
          verifiedByAdminId: actor.admin.id,
          rejectionReason: null,
        },
      });
      await this.audit.record(
        {
          actor,
          action: 'partner.approved',
          entityType: 'Partner',
          entityId: row.id,
          diff: { from, to: 'VERIFIED' },
          context,
        },
        tx,
      );
      return row;
    });

    return toAdminSummary(updated);
  }

  async rejectPartner(
    actor: AdminActor,
    partnerId: string,
    reason: string,
    context: AuditContext = {},
  ): Promise<AdminPartnerSummaryDto> {
    const partner = await this.findPartner(partnerId);
    if (partner.status !== 'PENDING_REVIEW') {
      throw new AppError('CONFLICT', 409, { reason: 'invalid_status' });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.partner.update({
        where: { id: partner.id },
        data: {
          status: 'REJECTED',
          rejectionReason: reason,
          verifiedAt: null,
          verifiedByAdminId: null,
        },
      });
      await this.audit.record(
        {
          actor,
          action: 'partner.rejected',
          entityType: 'Partner',
          entityId: row.id,
          diff: { from: partner.status, to: 'REJECTED', reason },
          context,
        },
        tx,
      );
      return row;
    });

    return toAdminSummary(updated);
  }

  async suspendPartner(
    actor: AdminActor,
    partnerId: string,
    reason: string,
    context: AuditContext = {},
  ): Promise<AdminPartnerSummaryDto> {
    const partner = await this.findPartner(partnerId);
    if (partner.status !== 'VERIFIED') {
      throw new AppError('CONFLICT', 409, { reason: 'invalid_status' });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.partner.update({
        where: { id: partner.id },
        data: { status: 'SUSPENDED', rejectionReason: reason },
      });
      await this.audit.record(
        {
          actor,
          action: 'partner.suspended',
          entityType: 'Partner',
          entityId: row.id,
          diff: { from: partner.status, to: 'SUSPENDED', reason },
          context,
        },
        tx,
      );
      return row;
    });

    return toAdminSummary(updated);
  }

  private toAdminDetail(partner: PartnerWithStaff): AdminPartnerDetailDto {
    return { ...toAdminSummary(partner), staff: partner.staff.map(toStaffDto) };
  }

  private async findPartner(partnerId: string): Promise<Partner> {
    const partner = await this.prisma.partner.findUnique({ where: { id: partnerId } });
    if (partner === null) {
      throw new AppError('NOT_FOUND', 404, { reason: 'partner_not_found' });
    }
    return partner;
  }

  private async findStaffOfPartner(
    partnerId: string,
    staffId: string,
  ): Promise<PartnerStaff> {
    const staff = await this.prisma.partnerStaff.findFirst({
      where: { id: staffId, partnerId },
    });
    // 404 for another partner's staff id, so ids cannot be probed.
    if (staff === null) {
      throw new AppError('NOT_FOUND', 404, { reason: 'staff_not_found' });
    }
    return staff;
  }

  private async assertOwnerRemains(
    staff: PartnerStaff,
    change: { readonly role?: string; readonly isActive?: boolean },
  ): Promise<void> {
    if (staff.role !== 'OWNER' || !staff.isActive) {
      return;
    }
    const demoting = change.role !== undefined && change.role !== 'OWNER';
    const deactivating = change.isActive === false;
    if (!demoting && !deactivating) {
      return;
    }

    const otherOwners = await this.prisma.partnerStaff.count({
      where: {
        partnerId: staff.partnerId,
        role: 'OWNER',
        isActive: true,
        id: { not: staff.id },
      },
    });
    if (otherOwners === 0) {
      throw new AppError('CONFLICT', 409, { reason: 'last_owner' });
    }
  }

  /**
   * Writes the Supabase role claim, but only when the token has none or still says
   * `guest`. An existing partner or staff claim is never downgraded or reshuffled.
   */
  private async ensureClaim(
    claims: AccessTokenClaims,
    role: 'partner' | 'partner_staff',
  ): Promise<void> {
    if (claims.claimRole !== null && claims.claimRole !== 'guest') {
      return;
    }
    await this.providers.supabaseAdmin.setRole(claims.subject, role);
  }

  private async trySetClaim(
    authUserId: string,
    role: 'partner' | 'partner_staff',
  ): Promise<void> {
    try {
      await this.providers.supabaseAdmin.setRole(authUserId, role);
    } catch (error) {
      logger.warn({ authUserId, error: errorMessageOf(error) }, 'failed to repair a role claim');
    }
  }
}
