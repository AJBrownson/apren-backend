import type { Admin, AdminRole, PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import { isUniqueViolation } from '../../lib/prisma-errors.js';
import type { Providers } from '../../providers/index.js';
import type { AuditContext, AuditService } from './audit.service.js';

export interface CreateAdminInput {
  readonly email: string;
  readonly fullName: string;
  readonly role: AdminRole;
  /** Use an existing Supabase auth user instead of creating one. */
  readonly authUserId?: string;
}

export interface CreateAdminResult {
  readonly admin: Admin;
  readonly authUserId: string;
  readonly created: boolean;
}

/**
 * Admins are created by `scripts/create-admin.ts`, never by an endpoint
 * (ARCHITECTURE.md 8). The operation is safe to re-run: it re-asserts the role claim
 * for an existing admin instead of failing.
 */
export class AdminService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly providers: Providers,
    private readonly audit: AuditService,
  ) {}

  async createAdmin(input: CreateAdminInput, context: AuditContext = {}): Promise<CreateAdminResult> {
    const email = input.email.trim().toLowerCase();

    const existing = await this.prisma.admin.findUnique({ where: { email } });
    if (existing !== null) {
      await this.providers.supabaseAdmin.setRole(existing.authUserId, 'admin');
      return { admin: existing, authUserId: existing.authUserId, created: false };
    }

    const authUser =
      input.authUserId === undefined
        ? await this.providers.supabaseAdmin.createUser({ email, fullName: input.fullName })
        : await this.providers.supabaseAdmin.getUser(input.authUserId);

    if (authUser === null) {
      throw new AppError('NOT_FOUND', 404, { reason: 'auth_user_not_found' });
    }
    if (authUser.email !== null && authUser.email !== email) {
      throw new AppError('CONFLICT', 409, { reason: 'email_mismatch' });
    }

    const admin = await this.createRow(
      {
        authUserId: authUser.id,
        email,
        fullName: input.fullName,
        role: input.role,
      },
      context,
    );

    await this.providers.supabaseAdmin.setRole(authUser.id, 'admin');
    return { admin, authUserId: authUser.id, created: true };
  }

  private async createRow(
    data: { authUserId: string; email: string; fullName: string; role: AdminRole },
    context: AuditContext,
  ): Promise<Admin> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.admin.create({ data });
        await this.audit.record(
          {
            actor: 'SYSTEM',
            action: 'admin.created',
            entityType: 'Admin',
            entityId: row.id,
            diff: { email: data.email, role: data.role },
            context,
          },
          tx,
        );
        return row;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError('CONFLICT', 409, { reason: 'admin_exists' });
      }
      throw error;
    }
  }
}
