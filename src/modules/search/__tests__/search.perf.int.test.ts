import { performance } from 'node:perf_hooks';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../../../test/helpers/app.js';
import { seedSearchListings } from '../search.seed.js';

const ctx = createTestContext();

function percentile95(samplesMs: readonly number[]): number {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[index] ?? 0;
}

describe('Search performance on 500 seeded listings (PHASES.md Phase 5)', () => {
  it('maintains p95 latency under 400 ms across 500 seeded listings', async () => {
    const seeded = await seedSearchListings(ctx.prisma, {
      count: 500,
      startDate: '2026-12-15',
      days: 10,
    });
    expect(seeded.listingsCreated).toBe(500);

    // Fresh statistics after the bulk seed, so the planner does not reuse a plan
    // from an earlier test's much smaller or differently shaped data.
    await ctx.prisma.$executeRawUnsafe(
      'ANALYZE "Listing", "ListingTranslation", "Partner", "RoomType", "RoomInventory", "DiningSlot", "ExperienceSession", "DiningDetails", "ExperienceDetails"',
    );

    const queries: Record<string, string | number>[] = [
      { state: 'Lagos', city: 'Lekki', vertical: 'STAY', limit: 20 },
      {
        vertical: 'STAY',
        state: 'Lagos',
        checkIn: '2026-12-16',
        checkOut: '2026-12-19',
        guests: 2,
        rooms: 1,
        sort: 'price_asc',
      },
      {
        vertical: 'STAY',
        checkIn: '2026-12-15',
        checkOut: '2026-12-18',
        amenities: 'WiFi,Pool',
        maxPriceKobo: 15_000_000,
        sort: 'rating',
      },
      { q: 'Grand Lekki Suites', sort: 'relevance' },
      { q: 'beta steady light relax', lang: 'pcm', sort: 'relevance' },
      { q: 'Atlantik Resrt', sort: 'relevance' }, // typo tolerance via pg_trgm
      { vertical: 'DINING', state: 'Lagos', date: '2026-12-16', guests: 4 },
      { q: 'party jollof suya', vertical: 'DINING', lang: 'pcm' },
      {
        vertical: 'EXPERIENCE',
        date: '2026-12-17',
        guests: 2,
        sort: 'price_desc',
      },
      { state: 'Federal Capital Territory', city: 'Abuja', sort: 'rating' },
      { state: 'Rivers', city: 'Port Harcourt', amenities: 'WiFi' },
      { vertical: 'STAY', minPriceKobo: 3_000_000, maxPriceKobo: 12_000_000, sort: 'price_asc' },
    ];

    // Warm up every query shape: connection pool, plan cache and buffer cache.
    for (const query of queries) {
      const response = await request(ctx.app).get('/v1/listings').query(query);
      expect(response.status).toBe(200);
    }

    const durationsMs: number[] = [];
    for (let round = 0; round < 3; round += 1) {
      for (const query of queries) {
        const start = performance.now();
        const response = await request(ctx.app).get('/v1/listings').query(query);
        const elapsedMs = performance.now() - start;

        expect(response.status).toBe(200);
        durationsMs.push(elapsedMs);
      }
    }

    const p95 = percentile95(durationsMs);
    expect(p95).toBeLessThan(400);
  });
});
