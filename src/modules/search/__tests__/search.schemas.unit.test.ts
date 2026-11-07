import { describe, expect, it } from 'vitest';
import {
  aiModelOutputSchema,
  aiSearchBodySchema,
  clampAndNormalizeAiFilters,
  normalizeAiSearchCacheKey,
  searchListingsQuerySchema,
} from '../search.schemas.js';
import { AI_SEARCH_LIMITS } from '../search.types.js';

describe('searchListingsQuerySchema', () => {
  it('parses valid filter combinations and splits comma-separated amenities', () => {
    const parsed = searchListingsQuerySchema.parse({
      vertical: 'STAY',
      state: ' Lagos ',
      city: ' Lekki ',
      q: ' beachfront hotel ',
      checkIn: '2026-12-20',
      checkOut: '2026-12-23',
      guests: '4',
      rooms: '2',
      minPriceKobo: '2000000',
      maxPriceKobo: '8000000',
      amenities: 'WiFi, Pool, WiFi , Gym',
      sort: 'price_asc',
      limit: '15',
      lang: 'pcm',
    });

    expect(parsed).toEqual({
      vertical: 'STAY',
      state: 'Lagos',
      city: 'Lekki',
      q: 'beachfront hotel',
      checkIn: '2026-12-20',
      checkOut: '2026-12-23',
      guests: 4,
      rooms: 2,
      minPriceKobo: 2_000_000,
      maxPriceKobo: 8_000_000,
      amenities: ['WiFi', 'Pool', 'Gym'],
      sort: 'price_asc',
      limit: '15',
      lang: 'pcm',
    });
  });

  it('supports repeated amenities query parameters', () => {
    const parsed = searchListingsQuerySchema.parse({
      amenities: ['WiFi,Pool', 'Breakfast'],
    });
    expect(parsed.amenities).toEqual(['WiFi', 'Pool', 'Breakfast']);
  });

  it('rejects unpaired or inverted checkIn/checkOut dates and >366 night windows', () => {
    expect(
      searchListingsQuerySchema.safeParse({ checkIn: '2026-12-20' }).success,
    ).toBe(false);
    expect(
      searchListingsQuerySchema.safeParse({ checkOut: '2026-12-22' }).success,
    ).toBe(false);
    expect(
      searchListingsQuerySchema.safeParse({
        checkIn: '2026-12-22',
        checkOut: '2026-12-22',
      }).success,
    ).toBe(false);
    expect(
      searchListingsQuerySchema.safeParse({
        checkIn: '2026-01-01',
        checkOut: '2027-01-05',
      }).success,
    ).toBe(false);
  });

  it('rejects inverted price ranges, invalid integers and unknown fields', () => {
    expect(
      searchListingsQuerySchema.safeParse({
        minPriceKobo: '5000000',
        maxPriceKobo: '1000000',
      }).success,
    ).toBe(false);
    expect(
      searchListingsQuerySchema.safeParse({ guests: '0' }).success,
    ).toBe(false);
    expect(
      searchListingsQuerySchema.safeParse({ rooms: 'abc' }).success,
    ).toBe(false);
    expect(
      searchListingsQuerySchema.safeParse({ unknownField: '1' }).success,
    ).toBe(false);
  });
});

describe('aiSearchBodySchema', () => {
  it('accepts a valid query and optional lang and rejects unknown fields', () => {
    expect(
      aiSearchBodySchema.parse({
        query: '  Find me a quiet hotel in Ikeja under 50k  ',
        lang: 'en',
      }),
    ).toEqual({
      query: 'Find me a quiet hotel in Ikeja under 50k',
      lang: 'en',
    });

    expect(aiSearchBodySchema.safeParse({ query: 'a' }).success).toBe(false);
    expect(
      aiSearchBodySchema.safeParse({ query: 'hotels in Lagos', extra: true }).success,
    ).toBe(false);
  });
});

describe('aiModelOutputSchema and clampAndNormalizeAiFilters', () => {
  it('validates clean model output and clamps extreme numbers', () => {
    const parsed = aiModelOutputSchema.parse({
      vertical: 'STAY',
      state: 'Lagos',
      city: 'Lekki',
      q: '  beach resort  ',
      checkIn: '2026-12-20',
      checkOut: '2026-12-22',
      date: null,
      guests: 500,
      rooms: 0,
      minPriceKobo: 0,
      maxPriceKobo: 99_000_000_000,
      amenities: ['WiFi', 'Pool', 'WiFi'],
      sort: 'price_asc',
    });

    const normalized = clampAndNormalizeAiFilters(parsed, {
      state: 'Lagos',
      city: 'Lekki',
    });

    expect(normalized).toEqual({
      vertical: 'STAY',
      state: 'Lagos',
      city: 'Lekki',
      q: 'beach resort',
      checkIn: '2026-12-20',
      checkOut: '2026-12-22',
      date: null,
      guests: AI_SEARCH_LIMITS.MAX_GUESTS,
      rooms: AI_SEARCH_LIMITS.MIN_ROOMS,
      minPriceKobo: 0,
      maxPriceKobo: AI_SEARCH_LIMITS.MAX_PRICE_KOBO,
      amenities: ['WiFi', 'Pool'],
      sort: 'price_asc',
    });
  });

  it('rejects negative prices, extra keys, unpaired dates and hostile SQL strings', () => {
    expect(
      aiModelOutputSchema.safeParse({ minPriceKobo: -100 }).success,
    ).toBe(false);
    expect(
      aiModelOutputSchema.safeParse({ maxPriceKobo: -1 }).success,
    ).toBe(false);
    expect(
      aiModelOutputSchema.safeParse({ minPriceKobo: 5000, maxPriceKobo: 1000 }).success,
    ).toBe(false);
    expect(
      aiModelOutputSchema.safeParse({ checkIn: '2026-12-20', checkOut: null }).success,
    ).toBe(false);
    expect(
      aiModelOutputSchema.safeParse({ vertical: 'STAY', rawSql: '1=1' }).success,
    ).toBe(false);
    expect(
      aiModelOutputSchema.safeParse({ q: "hotel'; DROP TABLE Listing; --" }).success,
    ).toBe(false);
    expect(
      aiModelOutputSchema.safeParse({ q: "hotel' OR '1'='1" }).success,
    ).toBe(false);
    expect(
      aiModelOutputSchema.safeParse({ city: 'Lagos\u0000' }).success,
    ).toBe(false);
  });

  it('normalizes cache keys deterministically regardless of case or extra whitespace', () => {
    expect(normalizeAiSearchCacheKey('2026-12-18', '  Hotels   in LEKKI  ')).toBe(
      normalizeAiSearchCacheKey('2026-12-18', 'hotels in lekki'),
    );
  });
});
