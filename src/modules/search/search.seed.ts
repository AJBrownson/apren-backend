import { randomUUID } from 'node:crypto';
import type { PrismaClient, Vertical } from '../../generated/prisma/client.js';
import { addStayDays, parseStayDate } from '../../lib/time.js';
import { LOCATION_SEED } from '../locations/locations.data.js';

export interface SeedSearchOptions {
  readonly count?: number;
  readonly startDate?: string;
  readonly days?: number;
}

export interface SeedSearchResult {
  readonly partnersCreated: number;
  readonly listingsCreated: number;
  readonly translationsCreated: number;
  readonly roomTypesCreated: number;
  readonly inventoryRowsCreated: number;
  readonly diningSlotsCreated: number;
  readonly experienceSessionsCreated: number;
}

const SEED_LOCATIONS = [
  { state: 'Lagos', city: 'Lekki', area: 'Phase 1' },
  { state: 'Lagos', city: 'Ikeja', area: 'GRA' },
  { state: 'Lagos', city: 'Lagos Island', area: 'Victoria Island' },
  { state: 'Lagos', city: 'Badagry', area: 'Beach Road' },
  { state: 'Federal Capital Territory', city: 'Abuja', area: 'Maitama' },
  { state: 'Federal Capital Territory', city: 'Bwari', area: 'Central' },
  { state: 'Rivers', city: 'Port Harcourt', area: 'Old GRA' },
  { state: 'Oyo', city: 'Ibadan', area: 'Bodija' },
  { state: 'Enugu', city: 'Enugu', area: 'Independence Layout' },
  { state: 'Cross River', city: 'Calabar', area: 'Marian' },
] as const;

const AMENITY_SETS: readonly (readonly string[])[] = [
  ['WiFi', 'Pool', 'Parking', 'Air Conditioning'],
  ['WiFi', 'Parking', 'Generator'],
  ['WiFi', 'Pool', 'Gym', 'Breakfast', 'Spa'],
  ['WiFi', 'Breakfast', 'Air Conditioning'],
  ['Parking', 'Generator', 'Bar'],
  ['WiFi', 'Pool', 'Beachfront', 'Bar'],
];

const STAY_ADJECTIVES = [
  'Grand',
  'Royal',
  'Palm',
  'Lagoon',
  'Atlantic',
  'Savannah',
  'Emerald',
  'Coral',
  'Harmony',
  'Crest',
] as const;

const STAY_NOUNS = [
  'Suites',
  'Hotel',
  'Resort',
  'Residences',
  'Lodge',
  'Court',
  'Boutique Hotel',
  'Villa',
] as const;

const DINING_NAMES = [
  'Bukka',
  'Suya Spot',
  'Jollof House',
  'Bistro',
  'Lagoon Grill',
  'Palmwine Lounge',
  'Seafood Kitchen',
  'Pepper Soup Garden',
] as const;

const EXPERIENCE_NAMES = [
  'Kayak Tour',
  'Art Gallery Walk',
  'Canopy Walk',
  'Suya Night Trail',
  'Boat Cruise',
  'Pottery Workshop',
  'Cooking Class',
  'Heritage Tour',
] as const;

/**
 * Seeds a realistic dataset (default 500 approved listings with English and Pidgin
 * translations, room types, multi-day stay inventory, dining slots, and experience
 * sessions) for local development and the Phase 5 p95 < 400 ms benchmark.
 */
export async function seedSearchListings(
  prisma: PrismaClient,
  options: SeedSearchOptions = {},
): Promise<SeedSearchResult> {
  const count = options.count ?? 500;
  const startDate = options.startDate ?? '2026-12-15';
  const days = options.days ?? 10;

  await prisma.location.createMany({
    data: LOCATION_SEED.map((row) => ({ state: row.state, city: row.city })),
    skipDuplicates: true,
  });

  const partnerCount = Math.max(10, Math.ceil(count / 25));
  const partnerRows = Array.from({ length: partnerCount }, (_, index) => {
    const id = randomUUID();
    return {
      id,
      businessName: `7even Hospitality Group ${index + 1}`,
      contactEmail: `seed-partner-${index + 1}-${id.slice(0, 8)}@7even.test`,
      status: 'VERIFIED' as const,
      verifiedAt: new Date('2026-11-01T10:00:00.000Z'),
      bankCode: '058',
      bankAccountLast4: '1234',
      bankAccountName: `SEVEN PARTNER ${index + 1}`,
      paystackSubaccountCode: `ACCT_seed_${id.replace(/-/g, '').slice(0, 16)}`,
    };
  });

  await prisma.partner.createMany({ data: partnerRows });

  const listingsData: {
    id: string;
    partnerId: string;
    vertical: Vertical;
    slug: string;
    status: 'APPROVED';
    bookingMode: 'INSTANT' | 'REQUEST';
    state: string;
    city: string;
    area: string;
    addressLine: string;
    amenities: string[];
    acceptsPoints: boolean;
    maxPointsPercent: number;
    ratingAvg: string;
    ratingCount: number;
  }[] = [];

  const translationsData: {
    id: string;
    listingId: string;
    locale: 'en' | 'pcm';
    name: string;
    description: string;
    isMachineTranslated: boolean;
  }[] = [];

  const stayDetailsData: {
    listingId: string;
    propertyType: string;
    checkInTime: string;
    checkOutTime: string;
    starRating: number;
  }[] = [];

  const diningDetailsData: {
    listingId: string;
    cuisine: string[];
    priceRange: number;
    maxPartySize: number;
    reservationPointsCost: number;
  }[] = [];

  const experienceDetailsData: {
    listingId: string;
    category: string;
    durationMins: number;
    meetingPoint: string;
    minAge: number;
  }[] = [];

  const roomTypesData: {
    id: string;
    listingId: string;
    maxGuests: number;
    totalUnits: number;
    basePriceKobo: bigint;
    isActive: boolean;
  }[] = [];

  const roomTypeTranslationsData: {
    id: string;
    roomTypeId: string;
    locale: 'en' | 'pcm';
    name: string;
    description: string;
  }[] = [];

  const roomInventoryData: {
    id: string;
    roomTypeId: string;
    date: Date;
    totalUnits: number;
    bookedUnits: number;
    priceKobo: bigint;
    closed: boolean;
  }[] = [];

  const diningSlotsData: {
    id: string;
    listingId: string;
    startsAt: Date;
    durationMins: number;
    capacity: number;
    bookedCovers: number;
    closed: boolean;
  }[] = [];

  const experienceSessionsData: {
    id: string;
    listingId: string;
    startsAt: Date;
    endsAt: Date;
    capacity: number;
    bookedSeats: number;
    priceKobo: bigint;
    closed: boolean;
  }[] = [];

  const dateObjects = Array.from({ length: days }, (_, dayOffset) =>
    parseStayDate(addStayDays(startDate, dayOffset)),
  );

  for (let i = 0; i < count; i += 1) {
    const id = randomUUID();
    const partner = partnerRows[i % partnerRows.length]!;
    const loc = SEED_LOCATIONS[i % SEED_LOCATIONS.length]!;
    const amenities = [...(AMENITY_SETS[i % AMENITY_SETS.length] ?? ['WiFi'])];
    const vertical: Vertical =
      i % 10 < 7 ? 'STAY' : i % 10 < 9 ? 'DINING' : 'EXPERIENCE';
    const ratingAvg = (3.2 + ((i * 7) % 18) / 10).toFixed(2);
    const ratingCount = 5 + ((i * 13) % 120);

    let enName: string;
    let enDescription: string;
    let pcmName: string;
    let pcmDescription: string;

    if (vertical === 'STAY') {
      const adj = STAY_ADJECTIVES[i % STAY_ADJECTIVES.length]!;
      const noun = STAY_NOUNS[i % STAY_NOUNS.length]!;
      enName = `${adj} ${loc.city} ${noun} ${i + 1}`;
      enDescription = `Comfortable ${noun.toLowerCase()} in ${loc.area}, ${loc.city}, ${loc.state} with ${amenities.join(', ')} and 24-hour power.`;
      pcmName = `${adj} ${loc.city} ${noun} ${i + 1}`;
      pcmDescription = `Beta ${noun.toLowerCase()} for ${loc.area}, ${loc.city} wey get ${amenities.join(', ')} and steady light make you relax well.`;

      stayDetailsData.push({
        listingId: id,
        propertyType: i % 3 === 0 ? 'Apartment' : 'Hotel',
        checkInTime: '14:00',
        checkOutTime: '11:00',
        starRating: 3 + (i % 3),
      });

      const rtId = randomUUID();
      const basePriceKobo = BigInt((25_000 + (i % 40) * 5_000) * 100);
      const totalUnits = 3 + (i % 6);
      const maxGuests = 2 + (i % 4);

      roomTypesData.push({
        id: rtId,
        listingId: id,
        maxGuests,
        totalUnits,
        basePriceKobo,
        isActive: true,
      });

      roomTypeTranslationsData.push({
        id: randomUUID(),
        roomTypeId: rtId,
        locale: 'en',
        name: 'Deluxe Room',
        description: 'Spacious air-conditioned room.',
      });

      const isSoldOutListing = i % 15 === 0;
      const isClosedListing = i % 23 === 0;

      for (const dateObj of dateObjects) {
        roomInventoryData.push({
          id: randomUUID(),
          roomTypeId: rtId,
          date: dateObj,
          totalUnits,
          bookedUnits: isSoldOutListing ? totalUnits : i % 2,
          priceKobo: basePriceKobo,
          closed: isClosedListing,
        });
      }
    } else if (vertical === 'DINING') {
      const diningTitle = DINING_NAMES[i % DINING_NAMES.length]!;
      enName = `${loc.city} ${diningTitle} ${i + 1}`;
      enDescription = `Authentic Nigerian and continental dining in ${loc.area}, ${loc.city} serving smoky jollof, grilled suya and fresh seafood.`;
      pcmName = `${loc.city} ${diningTitle} ${i + 1}`;
      pcmDescription = `Correct chop place for ${loc.area}, ${loc.city} wey dey serve party jollof, beta suya and cold drink.`;

      diningDetailsData.push({
        listingId: id,
        cuisine: ['Nigerian', 'Grill'],
        priceRange: 2 + (i % 3),
        maxPartySize: 6 + (i % 8),
        reservationPointsCost: 200,
      });

      for (let d = 0; d < Math.min(days, 5); d += 1) {
        const dayStr = addStayDays(startDate, d);
        diningSlotsData.push({
          id: randomUUID(),
          listingId: id,
          startsAt: new Date(`${dayStr}T18:00:00.000Z`),
          durationMins: 90,
          capacity: 20,
          bookedCovers: i % 17 === 0 ? 20 : 4,
          closed: false,
        });
      }
    } else {
      const expTitle = EXPERIENCE_NAMES[i % EXPERIENCE_NAMES.length]!;
      enName = `${loc.city} ${expTitle} ${i + 1}`;
      enDescription = `Guided local cultural and outdoor adventure in ${loc.area}, ${loc.city}, ${loc.state}.`;
      pcmName = `${loc.city} ${expTitle} ${i + 1}`;
      pcmDescription = `Jolly waka and local experience for ${loc.area}, ${loc.city} with tour guide.`;

      experienceDetailsData.push({
        listingId: id,
        category: i % 2 === 0 ? 'Culture' : 'Outdoors',
        durationMins: 120,
        meetingPoint: `${loc.area} Junction, ${loc.city}`,
        minAge: 12,
      });

      const sessionPriceKobo = BigInt((15_000 + (i % 20) * 2_500) * 100);
      for (let d = 0; d < Math.min(days, 5); d += 1) {
        const dayStr = addStayDays(startDate, d);
        experienceSessionsData.push({
          id: randomUUID(),
          listingId: id,
          startsAt: new Date(`${dayStr}T09:00:00.000Z`),
          endsAt: new Date(`${dayStr}T11:00:00.000Z`),
          capacity: 15,
          bookedSeats: i % 19 === 0 ? 15 : 3,
          priceKobo: sessionPriceKobo,
          closed: false,
        });
      }
    }

    listingsData.push({
      id,
      partnerId: partner.id,
      vertical,
      slug: `seed-${vertical.toLowerCase()}-${i + 1}-${id.slice(0, 8)}`,
      status: 'APPROVED',
      bookingMode: i % 2 === 0 ? 'INSTANT' : 'REQUEST',
      state: loc.state,
      city: loc.city,
      area: loc.area,
      addressLine: `${i + 1} ${loc.area} Way, ${loc.city}`,
      amenities,
      acceptsPoints: i % 2 === 0,
      maxPointsPercent: 20,
      ratingAvg,
      ratingCount,
    });

    translationsData.push(
      {
        id: randomUUID(),
        listingId: id,
        locale: 'en',
        name: enName,
        description: enDescription,
        isMachineTranslated: false,
      },
      {
        id: randomUUID(),
        listingId: id,
        locale: 'pcm',
        name: pcmName,
        description: pcmDescription,
        isMachineTranslated: true,
      },
    );
  }

  await prisma.listing.createMany({ data: listingsData });
  await prisma.listingTranslation.createMany({ data: translationsData });

  if (stayDetailsData.length > 0) {
    await prisma.stayDetails.createMany({ data: stayDetailsData });
  }
  if (diningDetailsData.length > 0) {
    await prisma.diningDetails.createMany({ data: diningDetailsData });
  }
  if (experienceDetailsData.length > 0) {
    await prisma.experienceDetails.createMany({ data: experienceDetailsData });
  }
  if (roomTypesData.length > 0) {
    await prisma.roomType.createMany({ data: roomTypesData });
    await prisma.roomTypeTranslation.createMany({ data: roomTypeTranslationsData });
  }
  if (roomInventoryData.length > 0) {
    await prisma.roomInventory.createMany({ data: roomInventoryData });
  }
  if (diningSlotsData.length > 0) {
    await prisma.diningSlot.createMany({ data: diningSlotsData });
  }
  if (experienceSessionsData.length > 0) {
    await prisma.experienceSession.createMany({ data: experienceSessionsData });
  }

  return {
    partnersCreated: partnerRows.length,
    listingsCreated: listingsData.length,
    translationsCreated: translationsData.length,
    roomTypesCreated: roomTypesData.length,
    inventoryRowsCreated: roomInventoryData.length,
    diningSlotsCreated: diningSlotsData.length,
    experienceSessionsCreated: experienceSessionsData.length,
  };
}
