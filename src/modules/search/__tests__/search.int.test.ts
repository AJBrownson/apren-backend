import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../../lib/prisma.js';
import { clock } from '../../../lib/time.js';
import type { FakeOpenAI } from '../../../providers/openai/openai.fake.js';
import {
  diningListing,
  diningSlot,
  experienceListing,
  experienceSession,
  guest,
  inventoryRange,
  location,
  partner,
  roomType,
  stayListing,
} from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import {
  aiSearchResponseSchema,
  searchListingsResponseSchema,
} from '../search.schemas.js';

const ctx = createTestContext();
const fakeOpenAi = ctx.providers.openai as FakeOpenAI;

describe('Search API (GET /v1/listings and POST /v1/search/ai)', () => {
  beforeEach(() => {
    fakeOpenAi.reset();
    ctx.services.search.configureAiSearchLimits();
  });

  describe('GET /v1/listings — visibility and basic filters', () => {
    it('returns only APPROVED, non-deleted listings from VERIFIED partners', async () => {
      const verifiedPartner = await partner({ status: 'VERIFIED' });
      const pendingPartner = await partner({ status: 'PENDING_REVIEW' });
      const suspendedPartner = await partner({ status: 'SUSPENDED' });

      const visible = await stayListing({
        partner: verifiedPartner,
        status: 'APPROVED',
        name: 'Visible Lagoon Stay',
      });
      await stayListing({ partner: verifiedPartner, status: 'DRAFT' });
      await stayListing({ partner: verifiedPartner, status: 'PENDING_REVIEW' });
      await stayListing({ partner: verifiedPartner, status: 'REJECTED' });
      await stayListing({ partner: verifiedPartner, status: 'SUSPENDED' });
      await stayListing({ partner: verifiedPartner, status: 'ARCHIVED' });
      await stayListing({
        partner: verifiedPartner,
        status: 'APPROVED',
        deletedAt: new Date(),
      });
      await stayListing({ partner: pendingPartner, status: 'APPROVED' });
      await stayListing({ partner: suspendedPartner, status: 'APPROVED' });

      const response = await request(ctx.app).get('/v1/listings');

      expect(response.status).toBe(200);
      const parsed = searchListingsResponseSchema.parse(response.body);
      expect(parsed.data.map((item) => item.id)).toEqual([visible.id]);
      expect(response.body.data[0]).not.toHaveProperty('status');
      expect(response.body.data[0]).not.toHaveProperty('rejectionReason');
    });

    it('combines state, city, vertical, amenities, guests, rooms and price filters', async () => {
      const matchStay = await stayListing({
        status: 'APPROVED',
        state: 'Lagos',
        city: 'Lekki',
        amenities: ['WiFi', 'Pool', 'Parking'],
        name: 'Lekki Palm Suites',
      });
      const matchRt = await roomType({
        listing: matchStay,
        maxGuests: 2,
        totalUnits: 3,
        basePriceKobo: 4_000_000n,
      });
      await inventoryRange({
        roomType: matchRt,
        from: '2026-12-20',
        to: '2026-12-22',
        totalUnits: 3,
        bookedUnits: 1,
        priceKobo: 4_000_000n,
      });

      // Wrong city
      const ikejaStay = await stayListing({
        status: 'APPROVED',
        state: 'Lagos',
        city: 'Ikeja',
        amenities: ['WiFi', 'Pool'],
      });
      const ikejaRt = await roomType({
        listing: ikejaStay,
        maxGuests: 4,
        totalUnits: 4,
        basePriceKobo: 4_000_000n,
      });
      await inventoryRange({
        roomType: ikejaRt,
        from: '2026-12-20',
        to: '2026-12-22',
      });

      // Missing amenity (no Pool)
      const noPoolStay = await stayListing({
        status: 'APPROVED',
        state: 'Lagos',
        city: 'Lekki',
        amenities: ['WiFi'],
      });
      const noPoolRt = await roomType({
        listing: noPoolStay,
        maxGuests: 4,
        totalUnits: 4,
        basePriceKobo: 4_000_000n,
      });
      await inventoryRange({
        roomType: noPoolRt,
        from: '2026-12-20',
        to: '2026-12-22',
      });

      // Price too high
      const priceyStay = await stayListing({
        status: 'APPROVED',
        state: 'Lagos',
        city: 'Lekki',
        amenities: ['WiFi', 'Pool'],
      });
      const priceyRt = await roomType({
        listing: priceyStay,
        maxGuests: 4,
        totalUnits: 4,
        basePriceKobo: 9_000_000n,
      });
      await inventoryRange({
        roomType: priceyRt,
        from: '2026-12-20',
        to: '2026-12-22',
        priceKobo: 9_000_000n,
      });

      const response = await request(ctx.app).get('/v1/listings').query({
        vertical: 'STAY',
        state: 'lagos',
        city: 'lekki',
        amenities: 'wifi,pool',
        checkIn: '2026-12-20',
        checkOut: '2026-12-22',
        guests: 4,
        rooms: 2,
        minPriceKobo: 3_000_000,
        maxPriceKobo: 5_000_000,
      });

      expect(response.status).toBe(200);
      const parsed = searchListingsResponseSchema.parse(response.body);
      expect(parsed.data).toHaveLength(1);
      expect(parsed.data[0]?.id).toBe(matchStay.id);
      expect(parsed.data[0]?.priceFromKobo).toBe(4_000_000);
    });
  });

  describe('GET /v1/listings — availability exclusion across verticals', () => {
    it('excludes stays with a sold-out night, closed night, missing date or insufficient room units', async () => {
      // Available for both nights (2026-12-20 and 2026-12-21)
      const availableStay = await stayListing({
        status: 'APPROVED',
        name: 'Available Stay',
      });
      const availableRt = await roomType({
        listing: availableStay,
        totalUnits: 2,
        basePriceKobo: 3_500_000n,
      });
      await inventoryRange({
        roomType: availableRt,
        from: '2026-12-20',
        to: '2026-12-21',
        totalUnits: 2,
        bookedUnits: 0,
      });

      // Sold out on the second night
      const soldOutStay = await stayListing({
        status: 'APPROVED',
        name: 'Sold Out Second Night',
      });
      const soldOutRt = await roomType({ listing: soldOutStay, totalUnits: 2 });
      await inventoryRange({
        roomType: soldOutRt,
        from: '2026-12-20',
        to: '2026-12-20',
        totalUnits: 2,
        bookedUnits: 0,
      });
      await inventoryRange({
        roomType: soldOutRt,
        from: '2026-12-21',
        to: '2026-12-21',
        totalUnits: 2,
        bookedUnits: 2,
      });

      // Closed on the first night
      const closedStay = await stayListing({
        status: 'APPROVED',
        name: 'Closed First Night',
      });
      const closedRt = await roomType({ listing: closedStay, totalUnits: 2 });
      await inventoryRange({
        roomType: closedRt,
        from: '2026-12-20',
        to: '2026-12-20',
        closed: true,
      });
      await inventoryRange({
        roomType: closedRt,
        from: '2026-12-21',
        to: '2026-12-21',
        closed: false,
      });

      // Missing inventory row on the second night
      const missingDateStay = await stayListing({
        status: 'APPROVED',
        name: 'Missing Second Night',
      });
      const missingDateRt = await roomType({
        listing: missingDateStay,
        totalUnits: 2,
      });
      await inventoryRange({
        roomType: missingDateRt,
        from: '2026-12-20',
        to: '2026-12-20',
      });

      const response = await request(ctx.app).get('/v1/listings').query({
        vertical: 'STAY',
        checkIn: '2026-12-20',
        checkOut: '2026-12-22',
        rooms: 2,
      });

      expect(response.status).toBe(200);
      const ids = searchListingsResponseSchema
        .parse(response.body)
        .data.map((item) => item.id);
      expect(ids).toEqual([availableStay.id]);
    });

    it('requires the SAME room type to satisfy both availability and price range', async () => {
      const hotel = await stayListing({
        status: 'APPROVED',
        name: 'Mixed Room Hotel',
      });
      const cheapSoldOutRt = await roomType({
        listing: hotel,
        basePriceKobo: 2_000_000n,
        totalUnits: 1,
      });
      const expensiveAvailableRt = await roomType({
        listing: hotel,
        basePriceKobo: 8_000_000n,
        totalUnits: 2,
      });
      await inventoryRange({
        roomType: cheapSoldOutRt,
        from: '2026-12-20',
        to: '2026-12-20',
        totalUnits: 1,
        bookedUnits: 1,
        priceKobo: 2_000_000n,
      });
      await inventoryRange({
        roomType: expensiveAvailableRt,
        from: '2026-12-20',
        to: '2026-12-20',
        totalUnits: 2,
        bookedUnits: 0,
        priceKobo: 8_000_000n,
      });

      const underCap = await request(ctx.app).get('/v1/listings').query({
        vertical: 'STAY',
        checkIn: '2026-12-20',
        checkOut: '2026-12-21',
        maxPriceKobo: 3_000_000,
      });
      expect(underCap.status).toBe(200);
      expect(underCap.body.data).toHaveLength(0);

      const higherCap = await request(ctx.app).get('/v1/listings').query({
        vertical: 'STAY',
        checkIn: '2026-12-20',
        checkOut: '2026-12-21',
        maxPriceKobo: 9_000_000,
      });
      expect(higherCap.status).toBe(200);
      expect(higherCap.body.data).toHaveLength(1);
      expect(higherCap.body.data[0]?.priceFromKobo).toBe(8_000_000);
    });

    it('filters dining listings by open slot capacity and maxPartySize on the requested date', async () => {
      const openRestaurant = await diningListing({
        status: 'APPROVED',
        name: 'Open Restaurant',
        maxPartySize: 8,
      });
      await diningSlot({
        listing: openRestaurant,
        startsAt: '2026-12-20T18:00:00.000Z',
        capacity: 10,
        bookedCovers: 4,
        closed: false,
      });

      const fullRestaurant = await diningListing({
        status: 'APPROVED',
        name: 'Full Restaurant',
        maxPartySize: 8,
      });
      await diningSlot({
        listing: fullRestaurant,
        startsAt: '2026-12-20T18:00:00.000Z',
        capacity: 10,
        bookedCovers: 8,
        closed: false,
      });

      const closedRestaurant = await diningListing({
        status: 'APPROVED',
        name: 'Closed Slot Restaurant',
        maxPartySize: 8,
      });
      await diningSlot({
        listing: closedRestaurant,
        startsAt: '2026-12-20T18:00:00.000Z',
        capacity: 10,
        bookedCovers: 0,
        closed: true,
      });

      const smallTableRestaurant = await diningListing({
        status: 'APPROVED',
        name: 'Small Table Restaurant',
        maxPartySize: 4,
      });
      await diningSlot({
        listing: smallTableRestaurant,
        startsAt: '2026-12-20T18:00:00.000Z',
        capacity: 10,
        bookedCovers: 0,
        closed: false,
      });

      const response = await request(ctx.app).get('/v1/listings').query({
        vertical: 'DINING',
        date: '2026-12-20',
        guests: 6,
      });

      expect(response.status).toBe(200);
      const ids = searchListingsResponseSchema
        .parse(response.body)
        .data.map((item) => item.id);
      expect(ids).toEqual([openRestaurant.id]);
    });

    it('filters experience listings by open session seats, date and price', async () => {
      const openExp = await experienceListing({
        status: 'APPROVED',
        name: 'Lagoon Kayak Tour',
      });
      await experienceSession({
        listing: openExp,
        startsAt: '2026-12-20T09:00:00.000Z',
        capacity: 10,
        bookedSeats: 6,
        priceKobo: 2_500_000n,
        closed: false,
      });

      const fullExp = await experienceListing({
        status: 'APPROVED',
        name: 'Full Kayak Tour',
      });
      await experienceSession({
        listing: fullExp,
        startsAt: '2026-12-20T09:00:00.000Z',
        capacity: 10,
        bookedSeats: 8,
        priceKobo: 2_500_000n,
        closed: false,
      });

      const closedExp = await experienceListing({
        status: 'APPROVED',
        name: 'Closed Kayak Tour',
      });
      await experienceSession({
        listing: closedExp,
        startsAt: '2026-12-20T09:00:00.000Z',
        capacity: 10,
        bookedSeats: 0,
        priceKobo: 2_500_000n,
        closed: true,
      });

      const response = await request(ctx.app).get('/v1/listings').query({
        vertical: 'EXPERIENCE',
        date: '2026-12-20',
        guests: 4,
        maxPriceKobo: 3_000_000,
      });

      expect(response.status).toBe(200);
      const parsed = searchListingsResponseSchema.parse(response.body);
      expect(parsed.data.map((item) => item.id)).toEqual([openExp.id]);
      expect(parsed.data[0]?.priceFromKobo).toBe(2_500_000);
    });
  });

  describe('GET /v1/listings — English & Pidgin text search, typo tolerance, and locale fallback', () => {
    it('finds listings by English and Pidgin text and tolerates typos via pg_trgm', async () => {
      const palmwineLounge = await diningListing({
        status: 'APPROVED',
        translations: [
          {
            locale: 'en',
            name: 'Eko Atlantic Rooftop Grill',
            description: 'Fresh seafood and grilled platter overlooking the ocean.',
          },
          {
            locale: 'pcm',
            name: 'Eko Atlantic Rooftop Grill',
            description:
              'Correct berekete suya and cold palmwine by di water side.',
          },
        ],
      });

      const quietStay = await stayListing({
        status: 'APPROVED',
        translations: [
          {
            locale: 'en',
            name: 'Maitama Serenity Villa',
            description: 'Peaceful boutique stay in Abuja.',
          },
        ],
      });

      // 1. Search by English description keyword
      const enRes = await request(ctx.app)
        .get('/v1/listings')
        .query({ q: 'seafood overlooking ocean' });
      expect(enRes.status).toBe(200);
      expect(enRes.body.data.map((item: { id: string }) => item.id)).toEqual([
        palmwineLounge.id,
      ]);

      // 2. Search by Pidgin description keyword ("berekete palmwine") even with default en locale
      const pcmRes = await request(ctx.app)
        .get('/v1/listings')
        .query({ q: 'berekete palmwine' });
      expect(pcmRes.status).toBe(200);
      expect(pcmRes.body.data.map((item: { id: string }) => item.id)).toEqual([
        palmwineLounge.id,
      ]);

      // 3. Typo tolerance on name ("Atlantik" for "Atlantic", "Serentiy" for "Serenity")
      const typoRes1 = await request(ctx.app)
        .get('/v1/listings')
        .query({ q: 'Atlantik' });
      expect(typoRes1.status).toBe(200);
      expect(typoRes1.body.data.map((item: { id: string }) => item.id)).toEqual([
        palmwineLounge.id,
      ]);

      const typoRes2 = await request(ctx.app)
        .get('/v1/listings')
        .query({ q: 'Serentiy Vila' });
      expect(typoRes2.status).toBe(200);
      expect(typoRes2.body.data.map((item: { id: string }) => item.id)).toEqual([
        quietStay.id,
      ]);
    });

    it('resolves Pidgin translation when requested and falls back to English with isFallback = true when missing', async () => {
      const withPidgin = await stayListing({
        status: 'APPROVED',
        translations: [
          {
            locale: 'en',
            name: 'Lagoon Breeze Hotel',
            description: 'English description here.',
          },
          {
            locale: 'pcm',
            name: 'Lagoon Breeze Hotel',
            description: 'Pidgin description wey sweet well well.',
          },
        ],
      });
      const englishOnly = await stayListing({
        status: 'APPROVED',
        translations: [
          {
            locale: 'en',
            name: 'Ikeja Crown Hotel',
            description: 'Only English text exists for this hotel.',
          },
        ],
      });

      const response = await request(ctx.app)
        .get('/v1/listings?lang=pcm')
        .set('accept-language', 'en');

      expect(response.status).toBe(200);
      const items = searchListingsResponseSchema.parse(response.body).data;
      const pcmItem = items.find((i) => i.id === withPidgin.id);
      const fallbackItem = items.find((i) => i.id === englishOnly.id);

      expect(pcmItem?.translation).toEqual({
        locale: 'pcm',
        name: 'Lagoon Breeze Hotel',
        description: 'Pidgin description wey sweet well well.',
        isFallback: false,
      });
      expect(fallbackItem?.translation).toEqual({
        locale: 'en',
        name: 'Ikeja Crown Hotel',
        description: 'Only English text exists for this hotel.',
        isFallback: true,
      });
    });
  });

  describe('GET /v1/listings — sorting and cursor pagination', () => {
    it('sorts and paginates accurately across price_asc, price_desc, rating and relevance', async () => {
      const stayCheap = await stayListing({
        status: 'APPROVED',
        name: 'Alpha Budget Stay',
      });
      await roomType({ listing: stayCheap, basePriceKobo: 2_000_000n });
      await prisma.listing.update({
        where: { id: stayCheap.id },
        data: { ratingAvg: '3.80', ratingCount: 10 },
      });

      const stayMid = await stayListing({
        status: 'APPROVED',
        name: 'Alpha Midrange Stay',
      });
      await roomType({ listing: stayMid, basePriceKobo: 4_500_000n });
      await prisma.listing.update({
        where: { id: stayMid.id },
        data: { ratingAvg: '4.90', ratingCount: 40 },
      });

      const stayLux = await stayListing({
        status: 'APPROVED',
        name: 'Alpha Luxury Stay',
      });
      await roomType({ listing: stayLux, basePriceKobo: 9_000_000n });
      await prisma.listing.update({
        where: { id: stayLux.id },
        data: { ratingAvg: '4.30', ratingCount: 25 },
      });

      // 1. price_asc pagination (limit=2 then page 2)
      const ascPage1 = await request(ctx.app)
        .get('/v1/listings')
        .query({ sort: 'price_asc', limit: 2 });
      expect(ascPage1.status).toBe(200);
      const asc1 = searchListingsResponseSchema.parse(ascPage1.body);
      expect(asc1.data.map((i) => i.id)).toEqual([stayCheap.id, stayMid.id]);
      expect(asc1.nextCursor).not.toBeNull();

      const ascPage2 = await request(ctx.app)
        .get('/v1/listings')
        .query({ sort: 'price_asc', limit: 2, cursor: asc1.nextCursor });
      expect(ascPage2.status).toBe(200);
      const asc2 = searchListingsResponseSchema.parse(ascPage2.body);
      expect(asc2.data.map((i) => i.id)).toEqual([stayLux.id]);
      expect(asc2.nextCursor).toBeNull();

      // 2. price_desc pagination
      const descPage1 = await request(ctx.app)
        .get('/v1/listings')
        .query({ sort: 'price_desc', limit: 2 });
      const desc1 = searchListingsResponseSchema.parse(descPage1.body);
      expect(desc1.data.map((i) => i.id)).toEqual([stayLux.id, stayMid.id]);

      const descPage2 = await request(ctx.app)
        .get('/v1/listings')
        .query({ sort: 'price_desc', limit: 2, cursor: desc1.nextCursor });
      const desc2 = searchListingsResponseSchema.parse(descPage2.body);
      expect(desc2.data.map((i) => i.id)).toEqual([stayCheap.id]);

      // 3. rating pagination
      const ratingPage1 = await request(ctx.app)
        .get('/v1/listings')
        .query({ sort: 'rating', limit: 2 });
      const rat1 = searchListingsResponseSchema.parse(ratingPage1.body);
      expect(rat1.data.map((i) => i.id)).toEqual([stayMid.id, stayLux.id]);

      const ratingPage2 = await request(ctx.app)
        .get('/v1/listings')
        .query({ sort: 'rating', limit: 2, cursor: rat1.nextCursor });
      const rat2 = searchListingsResponseSchema.parse(ratingPage2.body);
      expect(rat2.data.map((i) => i.id)).toEqual([stayCheap.id]);

      // 4. Rejects a cursor from price_asc when used with sort=rating
      const badCursorRes = await request(ctx.app)
        .get('/v1/listings')
        .query({ sort: 'rating', cursor: asc1.nextCursor });
      expect(badCursorRes.status).toBe(400);
      expect(badCursorRes.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('POST /v1/search/ai — structured AI search, validation, caching and rate limits', () => {
    it('parses an English or Pidgin sentence, clamps numbers, and returns interpretedFilters + results', async () => {
      clock.setTime('2026-12-18T10:00:00.000Z');
      await location({ state: 'Lagos', city: 'Lekki' });

      const lekkiHotel = await stayListing({
        status: 'APPROVED',
        state: 'Lagos',
        city: 'Lekki',
        amenities: ['WiFi', 'Pool'],
        translations: [
          {
            locale: 'en',
            name: 'Lekki Oasis Hotel',
            description: 'Quiet hotel with pool and wifi.',
          },
          {
            locale: 'pcm',
            name: 'Lekki Oasis Hotel',
            description: 'Beta hotel for Lekki wey get pool and wifi.',
          },
        ],
      });
      await roomType({
        listing: lekkiHotel,
        maxGuests: 4,
        totalUnits: 5,
        basePriceKobo: 4_500_000n,
      });

      fakeOpenAi.queueSearchResult({
        vertical: 'STAY',
        state: 'Lagos',
        city: 'Lekki',
        q: null,
        checkIn: null,
        checkOut: null,
        date: null,
        guests: 200, // should clamp to 50
        rooms: 0, // should clamp to 1
        minPriceKobo: null,
        maxPriceKobo: 5_000_000,
        amenities: ['WiFi', 'Pool'],
        sort: 'price_asc',
      });

      // Set maxGuests high enough on a second room type so clamped 50 guests matches
      await roomType({
        listing: lekkiHotel,
        maxGuests: 50,
        totalUnits: 5,
        basePriceKobo: 4_500_000n,
      });

      const response = await request(ctx.app).post('/v1/search/ai').send({
        query: 'Abeg find me hotel for Lekki with wifi and pool under 50k',
        lang: 'pcm',
      });

      expect(response.status).toBe(200);
      const body = aiSearchResponseSchema.parse(response.body).data;
      expect(fakeOpenAi.searchInputs).toEqual([
        {
          query: 'Abeg find me hotel for Lekki with wifi and pool under 50k',
          locale: 'pcm',
          today: '2026-12-18',
        },
      ]);
      expect(body.interpretedFilters).toEqual({
        vertical: 'STAY',
        state: 'Lagos',
        city: 'Lekki',
        q: null,
        checkIn: null,
        checkOut: null,
        date: null,
        guests: 50,
        rooms: 1,
        minPriceKobo: null,
        maxPriceKobo: 5_000_000,
        amenities: ['WiFi', 'Pool'],
        sort: 'price_asc',
      });
      expect(body.results).toHaveLength(1);
      expect(body.results[0]?.id).toBe(lekkiHotel.id);
      expect(body.results[0]?.translation.locale).toBe('pcm');
    });

    it('drops an unknown city or state from model output so it never reaches SQL', async () => {
      const lagosStay = await stayListing({
        status: 'APPROVED',
        state: 'Lagos',
        city: 'Ikeja',
        name: 'Ikeja Airport Hotel',
      });

      fakeOpenAi.queueSearchResult({
        vertical: 'STAY',
        state: 'Lagos',
        city: 'AtlantisNotARealCity',
        q: null,
        checkIn: null,
        checkOut: null,
        date: null,
        guests: null,
        rooms: null,
        minPriceKobo: null,
        maxPriceKobo: null,
        amenities: [],
        sort: 'relevance',
      });

      const response = await request(ctx.app).post('/v1/search/ai').send({
        query: 'Hotels in Atlantis, Lagos',
      });

      expect(response.status).toBe(200);
      const body = aiSearchResponseSchema.parse(response.body).data;
      expect(body.interpretedFilters.state).toBe('Lagos');
      expect(body.interpretedFilters.city).toBeNull();
      expect(body.results.map((r) => r.id)).toContain(lagosStay.id);
    });

    it('rejects malformed, negative-price, or hostile SQL model output with 503 AI_SEARCH_UNAVAILABLE', async () => {
      const invalidPayloads: unknown[] = [
        'not an object',
        { minPriceKobo: -5000 },
        { vertical: 'INVALID_VERTICAL' },
        { vertical: 'STAY', injectedField: 'DROP TABLE "Listing"' },
        { q: "hotel'; DROP TABLE \"Listing\"; --" },
        { checkIn: '2026-12-22', checkOut: '2026-12-20' },
      ];

      for (const [index, badOutput] of invalidPayloads.entries()) {
        fakeOpenAi.queueSearchResult(badOutput);

        const res = await request(ctx.app)
          .post('/v1/search/ai')
          .send({ query: `bad query case ${index}` });

        expect(res.status, `case ${index}`).toBe(503);
        expect(res.body.error).toMatchObject({
          code: 'AI_SEARCH_UNAVAILABLE',
          details: { reason: 'invalid_model_output' },
        });
      }

      // Provider throws (no scripted result in queue)
      const providerErrRes = await request(ctx.app)
        .post('/v1/search/ai')
        .send({ query: 'unscripted query triggers provider error' });
      expect(providerErrRes.status).toBe(503);
      expect(providerErrRes.body.error).toMatchObject({
        code: 'AI_SEARCH_UNAVAILABLE',
        details: { reason: 'provider_error' },
      });
    });

    it('serves normalized repeat queries from the 10-minute cache without calling OpenAI twice', async () => {
      clock.setTime('2026-12-18T12:00:00.000Z');
      await stayListing({
        status: 'APPROVED',
        state: 'Lagos',
        city: 'Ikeja',
      });

      fakeOpenAi.queueSearchResult({
        vertical: 'STAY',
        state: 'Lagos',
        city: 'Ikeja',
      });

      const first = await request(ctx.app)
        .post('/v1/search/ai')
        .send({ query: 'Hotels in Ikeja Lagos' });
      expect(first.status).toBe(200);
      expect(fakeOpenAi.searchInputs).toHaveLength(1);

      // Whitespace and casing variations hit the same normalized cache entry
      const second = await request(ctx.app)
        .post('/v1/search/ai')
        .send({ query: '   hotels   in   IKEJA lagos  ' });
      expect(second.status).toBe(200);
      expect(fakeOpenAi.searchInputs).toHaveLength(1);

      // Advance clock past 10 minutes -> cache expires -> calls OpenAI again
      clock.setTime('2026-12-18T12:10:01.000Z');
      fakeOpenAi.queueSearchResult({
        vertical: 'STAY',
        state: 'Lagos',
        city: 'Ikeja',
      });

      const third = await request(ctx.app)
        .post('/v1/search/ai')
        .send({ query: 'Hotels in Ikeja Lagos' });
      expect(third.status).toBe(200);
      expect(fakeOpenAi.searchInputs).toHaveLength(2);
    });

    it('enforces per-IP rate limits and per-user daily caps and resets when the clock advances', async () => {
      clock.setTime('2026-12-18T09:00:00.000Z');
      ctx.services.search.configureAiSearchLimits({
        rateLimitWindowMs: 60_000,
        rateLimitPerIpMax: 10,
        rateLimitPerUserMax: 2,
        dailyUserCap: 3,
      });

      const { actor: guestActor } = await guest({ verified: true });

      for (let i = 0; i < 6; i += 1) {
        fakeOpenAi.queueSearchResult({ vertical: 'STAY', state: 'Lagos' });
      }

      // Request 1 & 2 within the same minute succeed
      const r1 = await request(ctx.app)
        .post('/v1/search/ai')
        .set(guestActor.header)
        .send({ query: 'unique query 1' });
      const r2 = await request(ctx.app)
        .post('/v1/search/ai')
        .set(guestActor.header)
        .send({ query: 'unique query 2' });
      expect([r1.status, r2.status]).toEqual([200, 200]);

      // Request 3 within the same minute hits the per-user 1-minute window limit
      const r3 = await request(ctx.app)
        .post('/v1/search/ai')
        .set(guestActor.header)
        .send({ query: 'unique query 3' });
      expect(r3.status).toBe(429);
      expect(r3.body.error).toMatchObject({
        code: 'RATE_LIMITED',
        details: { reason: 'ai_search_rate_limited' },
      });

      // Advance clock by 61 seconds -> 1-minute window resets, request 3 succeeds (3rd of daily cap)
      clock.setTime('2026-12-18T09:01:01.000Z');
      const r4 = await request(ctx.app)
        .post('/v1/search/ai')
        .set(guestActor.header)
        .send({ query: 'unique query 3' });
      expect(r4.status).toBe(200);

      // Request 4 on the same day hits the daily cap of 3
      const r5 = await request(ctx.app)
        .post('/v1/search/ai')
        .set(guestActor.header)
        .send({ query: 'unique query 4' });
      expect(r5.status).toBe(429);
      expect(r5.body.error).toMatchObject({
        code: 'RATE_LIMITED',
        details: { reason: 'ai_search_daily_cap_exceeded' },
      });

      // Advance clock to next calendar day in Africa/Lagos -> daily cap resets
      clock.setTime('2026-12-19T00:05:00.000Z');
      const r6 = await request(ctx.app)
        .post('/v1/search/ai')
        .set(guestActor.header)
        .send({ query: 'unique query 4' });
      expect(r6.status).toBe(200);
    });
  });
});
