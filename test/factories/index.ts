import { randomUUID } from 'node:crypto';
import type {
  Admin,
  AdminRole,
  DiningSlot,
  ExperienceSession,
  Guest,
  ListingStatus,
  Partner,
  PartnerStaff,
  PartnerStatus,
  Prisma,
  RoomInventory,
  StaffRole,
  Vertical,
} from '../../src/generated/prisma/client.js';
import { prisma } from '../../src/lib/prisma.js';
import { stayDatesInclusive } from '../../src/lib/time.js';
import type { SettingKey } from '../../src/modules/settings/settings.registry.js';
import { resetSettingsCaches } from '../../src/modules/settings/settings.service.js';
import { generateListingSlug } from '../../src/modules/listings/listing-slug.js';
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
export interface SetSettingsOptions {
  /** Set false to leave the settings cache untouched (cache-behavior tests). */
  readonly resetCache?: boolean;
}

export async function setSettings(
  values: Partial<Record<SettingKey, unknown>>,
  options: SetSettingsOptions = {},
): Promise<void> {
  for (const [key, value] of Object.entries(values)) {
    const json = value as Prisma.InputJsonValue;
    await prisma.appSetting.upsert({
      where: { key },
      create: { key, value: json },
      update: { value: json },
    });
  }
  if (options.resetCache !== false) {
    resetSettingsCaches();
  }
}

export interface LocationFactoryOptions {
  readonly state?: string;
  readonly city?: string;
}

/** Creates one maintained state/city pair. The city is unique by default. */
export async function location(options: LocationFactoryOptions = {}) {
  return prisma.location.create({
    data: {
      state: options.state ?? 'Lagos',
      city: options.city ?? `Ikeja-${randomUUID().slice(0, 8)}`,
    },
  });
}

export interface ListingTranslationFixture {
  readonly locale: 'en' | 'pcm';
  readonly name: string;
  readonly description: string;
  readonly isMachineTranslated?: boolean;
  readonly reviewedAt?: Date | null;
}

export interface ListingImageFixture {
  readonly url: string;
  readonly altText?: string | null;
  readonly sortOrder?: number;
}

export interface ListingFactoryOptions {
  readonly partner?: Partner;
  readonly partnerId?: string;
  readonly status?: ListingStatus;
  readonly name?: string;
  readonly description?: string;
  readonly state?: string;
  readonly city?: string;
  readonly area?: string | null;
  readonly addressLine?: string;
  readonly latitude?: number | null;
  readonly longitude?: number | null;
  readonly amenities?: string[];
  readonly acceptsPoints?: boolean;
  readonly maxPointsPercent?: number;
  readonly bookingMode?: 'INSTANT' | 'REQUEST';
  readonly translations?: readonly ListingTranslationFixture[];
  readonly images?: readonly ListingImageFixture[];
  readonly coverImageUrl?: string | null;
  readonly slug?: string;
  readonly deletedAt?: Date | null;
  readonly createdAt?: Date;
}

const listingFixtureInclude = {
  translations: true,
  images: { orderBy: [{ sortOrder: 'asc' as const }, { id: 'asc' as const }] },
  stayDetails: true,
  diningDetails: true,
  experienceDetails: true,
} satisfies Prisma.ListingInclude;

export type ListingFixture = Prisma.ListingGetPayload<{
  include: typeof listingFixtureInclude;
}>;

async function resolveListingPartner(options: ListingFactoryOptions): Promise<Partner> {
  if (options.partner !== undefined) {
    return options.partner;
  }
  if (options.partnerId !== undefined) {
    return prisma.partner.findUniqueOrThrow({ where: { id: options.partnerId } });
  }
  return partner();
}

async function createListingFixture(
  vertical: Vertical,
  options: ListingFactoryOptions,
  details: Pick<
    Prisma.ListingCreateInput,
    'stayDetails' | 'diningDetails' | 'experienceDetails'
  >,
): Promise<ListingFixture> {
  const business = await resolveListingPartner(options);
  const name = options.name ?? 'Test Listing';
  const translations =
    options.translations ?? [
      {
        locale: 'en' as const,
        name,
        description: options.description ?? 'A comfortable place to stay in the city.',
      },
    ];
  const images = options.images ?? [];
  const firstImage = images[0]?.url ?? null;

  return prisma.listing.create({
    data: {
      partnerId: business.id,
      vertical,
      slug: options.slug ?? generateListingSlug(name),
      status: options.status ?? 'DRAFT',
      bookingMode: options.bookingMode ?? 'REQUEST',
      state: options.state ?? 'Lagos',
      city: options.city ?? 'Ikeja',
      area: options.area ?? null,
      addressLine: options.addressLine ?? '12 Test Street',
      latitude: options.latitude ?? null,
      longitude: options.longitude ?? null,
      amenities: options.amenities ?? [],
      acceptsPoints: options.acceptsPoints ?? false,
      maxPointsPercent: options.maxPointsPercent ?? 20,
      coverImageUrl: options.coverImageUrl === undefined ? firstImage : options.coverImageUrl,
      ratingAvg: 0,
      ratingCount: 0,
      deletedAt: options.deletedAt ?? null,
      ...(options.createdAt === undefined ? {} : { createdAt: options.createdAt }),
      translations: {
        create: translations.map((translation) => ({
          locale: translation.locale,
          name: translation.name,
          description: translation.description,
          isMachineTranslated: translation.isMachineTranslated ?? false,
          reviewedAt: translation.reviewedAt ?? null,
        })),
      },
      ...(images.length === 0
        ? {}
        : {
            images: {
              create: images.map((image, index) => ({
                url: image.url,
                altText: image.altText ?? null,
                sortOrder: image.sortOrder ?? index,
              })),
            },
          }),
      ...details,
    },
    include: listingFixtureInclude,
  });
}

export interface StayListingOptions extends ListingFactoryOptions {
  readonly propertyType?: string;
  readonly checkInTime?: string;
  readonly checkOutTime?: string;
  readonly starRating?: number | null;
}

export async function stayListing(options: StayListingOptions = {}): Promise<ListingFixture> {
  return createListingFixture('STAY', options, {
    stayDetails: {
      create: {
        propertyType: options.propertyType ?? 'Hotel',
        checkInTime: options.checkInTime ?? '14:00',
        checkOutTime: options.checkOutTime ?? '11:00',
        starRating: options.starRating ?? null,
      },
    },
  });
}

export interface DiningListingOptions extends ListingFactoryOptions {
  readonly cuisine?: string[];
  readonly priceRange?: number | null;
  readonly maxPartySize?: number;
  readonly reservationPointsCost?: number;
}

export async function diningListing(
  options: DiningListingOptions = {},
): Promise<ListingFixture> {
  return createListingFixture('DINING', options, {
    diningDetails: {
      create: {
        cuisine: options.cuisine ?? ['Nigerian'],
        priceRange: options.priceRange ?? null,
        maxPartySize: options.maxPartySize ?? 8,
        reservationPointsCost: options.reservationPointsCost ?? 0,
      },
    },
  });
}

export interface ExperienceListingOptions extends ListingFactoryOptions {
  readonly category?: string;
  readonly durationMins?: number;
  readonly meetingPoint?: string | null;
  readonly minAge?: number | null;
}

export async function experienceListing(
  options: ExperienceListingOptions = {},
): Promise<ListingFixture> {
  return createListingFixture('EXPERIENCE', options, {
    experienceDetails: {
      create: {
        category: options.category ?? 'Culture',
        durationMins: options.durationMins ?? 120,
        meetingPoint: options.meetingPoint ?? null,
        minAge: options.minAge ?? null,
      },
    },
  });
}

export interface RoomTypeTranslationFixture {
  readonly locale: 'en' | 'pcm';
  readonly name: string;
  readonly description?: string | null;
}

export interface RoomTypeFactoryOptions {
  readonly listing?: { readonly id: string };
  readonly listingId?: string;
  readonly name?: string;
  readonly description?: string | null;
  readonly maxGuests?: number;
  readonly totalUnits?: number;
  readonly basePriceKobo?: bigint | number;
  readonly isActive?: boolean;
  readonly translations?: readonly RoomTypeTranslationFixture[];
}

const roomTypeFixtureInclude = {
  translations: true,
} satisfies Prisma.RoomTypeInclude;

export type RoomTypeFixture = Prisma.RoomTypeGetPayload<{
  include: typeof roomTypeFixtureInclude;
}>;

export async function roomType(
  options: RoomTypeFactoryOptions = {},
): Promise<RoomTypeFixture> {
  const listingId =
    options.listing?.id ?? options.listingId ?? (await stayListing()).id;
  const name = options.name ?? 'Deluxe Room';
  const translations =
    options.translations ?? [
      {
        locale: 'en' as const,
        name,
        description: options.description ?? 'A quiet room with a king bed.',
      },
    ];
  const basePriceKobo =
    options.basePriceKobo === undefined ? 4_500_000n : BigInt(options.basePriceKobo);

  return prisma.roomType.create({
    data: {
      listingId,
      maxGuests: options.maxGuests ?? 2,
      totalUnits: options.totalUnits ?? 5,
      basePriceKobo,
      isActive: options.isActive ?? true,
      translations: {
        create: translations.map((translation) => ({
          locale: translation.locale,
          name: translation.name,
          description: translation.description ?? null,
        })),
      },
    },
    include: roomTypeFixtureInclude,
  });
}

export interface InventoryRangeOptions {
  readonly roomType?: {
    readonly id: string;
    readonly totalUnits: number;
    readonly basePriceKobo: bigint;
  };
  readonly roomTypeId?: string;
  readonly from: string;
  readonly to: string;
  readonly totalUnits?: number;
  readonly bookedUnits?: number;
  readonly priceKobo?: bigint | number;
  readonly closed?: boolean;
}

/**
 * Seeds `RoomInventory` rows for every calendar date in `[from, to]` (inclusive).
 */
export async function inventoryRange(
  options: InventoryRangeOptions,
): Promise<RoomInventory[]> {
  const targetRoomType =
    options.roomType ??
    (options.roomTypeId !== undefined
      ? await prisma.roomType.findUniqueOrThrow({ where: { id: options.roomTypeId } })
      : await roomType());

  const dates = stayDatesInclusive(options.from, options.to);
  const totalUnits = options.totalUnits ?? targetRoomType.totalUnits;
  const bookedUnits = options.bookedUnits ?? 0;
  const priceKobo =
    options.priceKobo === undefined
      ? targetRoomType.basePriceKobo
      : BigInt(options.priceKobo);
  const closed = options.closed ?? false;

  const rows: RoomInventory[] = [];
  for (const date of dates) {
    const row = await prisma.roomInventory.upsert({
      where: {
        roomTypeId_date: {
          roomTypeId: targetRoomType.id,
          date,
        },
      },
      create: {
        roomTypeId: targetRoomType.id,
        date,
        totalUnits,
        bookedUnits,
        priceKobo,
        closed,
      },
      update: {
        totalUnits,
        bookedUnits,
        priceKobo,
        closed,
      },
    });
    rows.push(row);
  }
  return rows;
}

export interface DiningSlotFactoryOptions {
  readonly listing?: { readonly id: string };
  readonly listingId?: string;
  readonly startsAt?: Date | string;
  readonly durationMins?: number;
  readonly capacity?: number;
  readonly bookedCovers?: number;
  readonly closed?: boolean;
}

export async function diningSlot(
  options: DiningSlotFactoryOptions = {},
): Promise<DiningSlot> {
  const listingId =
    options.listing?.id ?? options.listingId ?? (await diningListing()).id;
  const startsAt =
    options.startsAt === undefined
      ? new Date('2026-12-20T18:00:00.000Z')
      : typeof options.startsAt === 'string'
        ? new Date(options.startsAt)
        : options.startsAt;

  return prisma.diningSlot.create({
    data: {
      listingId,
      startsAt,
      durationMins: options.durationMins ?? 90,
      capacity: options.capacity ?? 20,
      bookedCovers: options.bookedCovers ?? 0,
      closed: options.closed ?? false,
    },
  });
}

export interface ExperienceSessionFactoryOptions {
  readonly listing?: { readonly id: string };
  readonly listingId?: string;
  readonly startsAt?: Date | string;
  readonly endsAt?: Date | string;
  readonly capacity?: number;
  readonly bookedSeats?: number;
  readonly priceKobo?: bigint | number;
  readonly closed?: boolean;
}

export async function experienceSession(
  options: ExperienceSessionFactoryOptions = {},
): Promise<ExperienceSession> {
  const listingId =
    options.listing?.id ?? options.listingId ?? (await experienceListing()).id;
  const startsAt =
    options.startsAt === undefined
      ? new Date('2026-12-20T09:00:00.000Z')
      : typeof options.startsAt === 'string'
        ? new Date(options.startsAt)
        : options.startsAt;
  const endsAt =
    options.endsAt === undefined
      ? new Date(startsAt.getTime() + 120 * 60_000)
      : typeof options.endsAt === 'string'
        ? new Date(options.endsAt)
        : options.endsAt;
  const priceKobo =
    options.priceKobo === undefined ? 2_500_000n : BigInt(options.priceKobo);

  return prisma.experienceSession.create({
    data: {
      listingId,
      startsAt,
      endsAt,
      capacity: options.capacity ?? 12,
      bookedSeats: options.bookedSeats ?? 0,
      priceKobo,
      closed: options.closed ?? false,
    },
  });
}

