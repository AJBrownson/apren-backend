import { describe, expect, it } from 'vitest';
import {
  bulkRoomInventorySchema,
  createDiningSlotSchema,
  createExperienceSessionSchema,
  createRoomTypeSchema,
  listPartnerWindowQuerySchema,
  partnerCalendarQuerySchema,
  publicAvailabilityQuerySchema,
  updateDiningSlotSchema,
  updateExperienceSessionSchema,
  updateRoomTypeSchema,
} from '../inventory.schemas.js';

describe('inventory zod schemas', () => {
  it('accepts valid room type creation and rejects unknown fields or invalid prices', () => {
    const parsed = createRoomTypeSchema.parse({
      name: 'Executive Suite',
      description: 'Spacious suite overlooking the lagoon.',
      maxGuests: 3,
      totalUnits: 4,
      basePriceKobo: 8_500_000,
      translations: {
        pcm: {
          name: 'Big Boss Suite',
          description: 'Clean big room wey face lagoon.',
        },
      },
    });
    expect(parsed.name).toBe('Executive Suite');

    expect(() =>
      createRoomTypeSchema.parse({
        name: 'Executive Suite',
        maxGuests: 2,
        totalUnits: 4,
        basePriceKobo: 8_500_000,
        extraField: true,
      }),
    ).toThrow();

    expect(() =>
      createRoomTypeSchema.parse({
        name: 'Executive Suite',
        maxGuests: 2,
        totalUnits: 4,
        basePriceKobo: 0,
      }),
    ).toThrow();
  });

  it('requires at least one field on updateRoomTypeSchema', () => {
    expect(() => updateRoomTypeSchema.parse({})).toThrow();
    expect(() => updateRoomTypeSchema.parse({ translations: {} })).toThrow();

    const parsed = updateRoomTypeSchema.parse({
      maxGuests: 4,
      translations: {
        en: { name: 'Updated Room' },
      },
    });
    expect(parsed.maxGuests).toBe(4);
  });

  it('validates bulkRoomInventorySchema date ranges and required override fields', () => {
    const valid = bulkRoomInventorySchema.parse({
      from: '2026-12-20',
      to: '2026-12-25',
      priceKobo: 5_000_000,
      closed: false,
    });
    expect(valid.from).toBe('2026-12-20');

    // Missing all override fields
    expect(() =>
      bulkRoomInventorySchema.parse({
        from: '2026-12-20',
        to: '2026-12-25',
      }),
    ).toThrow();

    // Inverted date range
    expect(() =>
      bulkRoomInventorySchema.parse({
        from: '2026-12-25',
        to: '2026-12-20',
        closed: true,
      }),
    ).toThrow();

    // Range > 366 days
    expect(() =>
      bulkRoomInventorySchema.parse({
        from: '2026-01-01',
        to: '2027-01-10',
        closed: true,
      }),
    ).toThrow();

    // Impossible calendar date
    expect(() =>
      bulkRoomInventorySchema.parse({
        from: '2026-02-30',
        to: '2026-03-02',
        closed: true,
      }),
    ).toThrow();
  });

  it('validates partnerCalendarQuerySchema and listPartnerWindowQuerySchema', () => {
    expect(
      partnerCalendarQuerySchema.parse({ from: '2026-12-01', to: '2026-12-31' }),
    ).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(() =>
      partnerCalendarQuerySchema.parse({ from: '2026-12-31', to: '2026-12-01' }),
    ).toThrow();

    expect(listPartnerWindowQuerySchema.parse({})).toEqual({});
    expect(listPartnerWindowQuerySchema.parse({ from: '2026-12-01' })).toEqual({
      from: '2026-12-01',
    });
    expect(() =>
      listPartnerWindowQuerySchema.parse({ from: '2026-12-10', to: '2026-12-01' }),
    ).toThrow();
  });

  it('validates dining slot and experience session schemas', () => {
    expect(
      createDiningSlotSchema.parse({
        startsAt: '2026-12-20T19:00:00.000Z',
        durationMins: 90,
        capacity: 24,
      }),
    ).toMatchObject({ capacity: 24 });

    expect(() => updateDiningSlotSchema.parse({})).toThrow();

    expect(
      createExperienceSessionSchema.parse({
        startsAt: '2026-12-20T09:00:00.000Z',
        endsAt: '2026-12-20T11:00:00.000Z',
        capacity: 15,
        priceKobo: 2_500_000,
      }),
    ).toMatchObject({ capacity: 15 });

    // endsAt <= startsAt
    expect(() =>
      createExperienceSessionSchema.parse({
        startsAt: '2026-12-20T11:00:00.000Z',
        endsAt: '2026-12-20T09:00:00.000Z',
        capacity: 15,
        priceKobo: 2_500_000,
      }),
    ).toThrow();

    expect(() => updateExperienceSessionSchema.parse({})).toThrow();
  });

  it('validates publicAvailabilityQuerySchema', () => {
    expect(
      publicAvailabilityQuerySchema.parse({
        roomTypeId: '00000000-0000-4000-8000-000000000001',
        from: '2026-12-20',
        to: '2026-12-22',
        lang: 'pcm',
      }),
    ).toMatchObject({ lang: 'pcm' });

    expect(() =>
      publicAvailabilityQuerySchema.parse({
        unknownParam: '1',
      }),
    ).toThrow();
  });
});
