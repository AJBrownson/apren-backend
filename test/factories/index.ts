import { randomUUID } from 'node:crypto';
import type {
  Admin,
  AdminRole,
  Guest,
  Partner,
  PartnerStaff,
  PartnerStatus,
  Prisma,
  StaffRole,
} from '../../src/generated/prisma/client.js';
import { prisma } from '../../src/lib/prisma.js';
import type { SettingKey } from '../../src/modules/settings/settings.registry.js';
import { testActor, type TestActor } from '../helpers/auth.js';

function uniqueEmail(prefix: string): string {
  return `${prefix}-${randomUUID()}@example.test`;
}

export interface GuestFactoryOptions {
  readonly verified?: boolean;
  readonly points?: number;
  readonly fullName?: string;
  readonly email?: string;
  readonly authUserId?: string;
  readonly deleted?: boolean;
}

export interface GuestFixture {
  readonly guest: Guest;
  readonly actor: TestActor;
}

/** Creates a guest and an auth header for it (TESTING.md 5). */
export async function guest(options: GuestFactoryOptions = {}): Promise<GuestFixture> {
  const email = options.email ?? uniqueEmail('guest');
  const authUserId = options.authUserId ?? randomUUID();
  const verified = options.verified ?? true;
  const now = new Date();

  const row = await prisma.guest.create({
    data: {
      authUserId,
      email,
      fullName: options.fullName ?? 'Test Guest',
      pointsBalance: options.points ?? 0,
      emailVerifiedAt: verified ? now : null,
      ...(options.deleted === true ? { deletedAt: now } : {}),
    },
  });

  return {
    guest: row,
    actor: testActor({ authUserId, email, claimRole: 'guest' }),
  };
}

export interface PartnerStaffFactoryOptions {
  readonly staffRole?: StaffRole;
  readonly partnerStatus?: PartnerStatus;
  readonly isActive?: boolean;
  readonly businessName?: string;
}

export interface PartnerStaffFixture {
  readonly partner: Partner;
  readonly staff: PartnerStaff;
  readonly actor: TestActor;
}

/** Creates a partner business plus one partner-side login. */
export async function partnerStaff(
  options: PartnerStaffFactoryOptions = {},
): Promise<PartnerStaffFixture> {
  const status = options.partnerStatus ?? 'VERIFIED';
  const email = uniqueEmail('partner');

  const partner = await prisma.partner.create({
    data: {
      businessName: options.businessName ?? 'Test Partner',
      contactEmail: email,
      status,
      verifiedAt: status === 'VERIFIED' ? new Date() : null,
    },
  });

  const staff = await prisma.partnerStaff.create({
    data: {
      partnerId: partner.id,
      authUserId: randomUUID(),
      email,
      fullName: 'Test Partner Staff',
      role: options.staffRole ?? 'OWNER',
      isActive: options.isActive ?? true,
    },
  });

  return {
    partner,
    staff,
    actor: testActor({
      authUserId: staff.authUserId,
      email: staff.email,
      claimRole: staff.role === 'OWNER' ? 'partner' : 'partner_staff',
    }),
  };
}

export interface AdminFactoryOptions {
  readonly role?: AdminRole;
  readonly isActive?: boolean;
  readonly fullName?: string;
}

export interface AdminFixture {
  readonly admin: Admin;
  readonly actor: TestActor;
}

export async function admin(options: AdminFactoryOptions = {}): Promise<AdminFixture> {
  const email = uniqueEmail('admin');
  const row = await prisma.admin.create({
    data: {
      authUserId: randomUUID(),
      email,
      fullName: options.fullName ?? 'Test Admin',
      role: options.role ?? 'SUPER',
      isActive: options.isActive ?? true,
    },
  });

  return {
    admin: row,
    actor: testActor({ authUserId: row.authUserId, email: row.email, claimRole: 'admin' }),
  };
}

/** Writes settings rows directly, bypassing the service so tests can seed any value. */
export async function setSettings(values: Partial<Record<SettingKey, unknown>>): Promise<void> {
  for (const [key, value] of Object.entries(values)) {
    const json = value as Prisma.InputJsonValue;
    await prisma.appSetting.upsert({
      where: { key },
      create: { key, value: json },
      update: { value: json },
    });
  }
}
