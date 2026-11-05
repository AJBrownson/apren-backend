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

export interface PartnerFactoryOptions {
  readonly businessName?: string;
  readonly contactEmail?: string;
  readonly contactPhone?: string;
  readonly status?: PartnerStatus;
  readonly bankCode?: string;
  readonly bankAccountLast4?: string;
  readonly bankAccountName?: string;
  readonly paystackSubaccountCode?: string;
}

/**
 * Creates a partner business on its own, for tests that need a second business or
 * an admin review target. Most partner-side tests want `partnerStaff`.
 */
export async function partner(options: PartnerFactoryOptions = {}): Promise<Partner> {
  const status = options.status ?? 'VERIFIED';
  const email = options.contactEmail ?? uniqueEmail('partner');

  return prisma.partner.create({
    data: {
      businessName: options.businessName ?? 'Test Partner',
      contactEmail: email,
      contactPhone: options.contactPhone ?? null,
      status,
      verifiedAt: status === 'VERIFIED' ? new Date() : null,
      ...(options.bankCode === undefined ? {} : { bankCode: options.bankCode }),
      ...(options.bankAccountLast4 === undefined
        ? {}
        : { bankAccountLast4: options.bankAccountLast4 }),
      ...(options.bankAccountName === undefined
        ? {}
        : { bankAccountName: options.bankAccountName }),
      ...(options.paystackSubaccountCode === undefined
        ? {}
        : { paystackSubaccountCode: options.paystackSubaccountCode }),
    },
  });
}

export interface StaffFactoryOptions {
  readonly staffRole?: StaffRole;
  readonly isActive?: boolean;
  readonly fullName?: string;
  readonly email?: string;
}

export interface StaffFixture {
  readonly staff: PartnerStaff;
  readonly actor: TestActor;
}

/** Adds one partner-side login to an existing business (a second owner, a manager). */
export async function addPartnerStaff(
  business: Partner,
  options: StaffFactoryOptions = {},
): Promise<StaffFixture> {
  const email = options.email ?? uniqueEmail('partner');

  const staff = await prisma.partnerStaff.create({
    data: {
      partnerId: business.id,
      authUserId: randomUUID(),
      email,
      fullName: options.fullName ?? 'Test Partner Staff',
      role: options.staffRole ?? 'OWNER',
      isActive: options.isActive ?? true,
    },
  });

  return {
    staff,
    actor: testActor({
      authUserId: staff.authUserId,
      email: staff.email,
      claimRole: staff.role === 'OWNER' ? 'partner' : 'partner_staff',
    }),
  };
}

export interface PartnerStaffFactoryOptions extends StaffFactoryOptions {
  readonly partnerStatus?: PartnerStatus;
  readonly businessName?: string;
  /** Reuse an existing business instead of creating one (ownership tests). */
  readonly partnerId?: string;
}

export interface PartnerStaffFixture extends StaffFixture {
  readonly partner: Partner;
}

/** Creates a partner business plus one partner-side login. */
export async function partnerStaff(
  options: PartnerStaffFactoryOptions = {},
): Promise<PartnerStaffFixture> {
  const business =
    options.partnerId === undefined
      ? await partner({
          status: options.partnerStatus ?? 'VERIFIED',
          ...(options.businessName === undefined ? {} : { businessName: options.businessName }),
        })
      : await prisma.partner.findUniqueOrThrow({ where: { id: options.partnerId } });

  const staff = await addPartnerStaff(business, options);

  return { partner: business, staff: staff.staff, actor: staff.actor };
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
