import { describe, expect, it } from 'vitest';
import { prisma } from '../prisma.js';
import { constraintExists, listPublicTables, tablesWithoutRls } from '../../../test/helpers/db.js';

describe('database schema and safety rails', () => {
  it('applies every migration to a fresh database', async () => {
    const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
      select count(*)::bigint as count from "_prisma_migrations" where finished_at is not null
    `;
    expect(Number(rows[0]?.count ?? 0n)).toBeGreaterThanOrEqual(2);
  });

  it('creates the tables the domain depends on', async () => {
    const tables = await listPublicTables();
    for (const table of [
      'Guest',
      'Partner',
      'Listing',
      'RoomInventory',
      'Booking',
      'BookingNight',
      'Payment',
      'PaymentEvent',
      'LedgerEntry',
      'PointsLedger',
      'AuditLog',
      'AppSetting',
    ]) {
      expect(tables).toContain(table);
    }
  });

  it('enables row level security on every public table', async () => {
    const unprotected = await tablesWithoutRls();
    expect(unprotected).toEqual([]);
  });

  it('adds the check constraints that stop overselling and negative points', async () => {
    for (const [table, constraint] of [
      ['Guest', 'guest_points_nonnegative'],
      ['RoomInventory', 'inv_room_bounds'],
      ['DiningSlot', 'inv_dining_bounds'],
      ['ExperienceSession', 'inv_session_bounds'],
      ['Booking', 'booking_money_nonnegative'],
      ['Review', 'review_rating_range'],
      ['Listing', 'listing_points_percent'],
    ] as const) {
      expect(await constraintExists(table, constraint)).toBe(true);
    }
  });

  it('rejects a negative points balance at the database level', async () => {
    await expect(
      prisma.guest.create({
        data: {
          authUserId: '00000000-0000-4000-8000-000000000001',
          email: 'negative@example.com',
          fullName: 'Negative Points',
          pointsBalance: -1,
        },
      }),
    ).rejects.toThrow();
  });

  it('makes the search vector a generated column with full text and trigram indexes', async () => {
    const columns = await prisma.$queryRaw<Array<{ is_generated: string }>>`
      select is_generated from information_schema.columns
      where table_name = 'ListingTranslation' and column_name = 'searchVector'
    `;
    expect(columns[0]?.is_generated).toBe('ALWAYS');

    const indexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
      select indexname from pg_indexes
      where tablename = 'ListingTranslation' and indexname in (
        'ListingTranslation_search_idx', 'ListingTranslation_name_trgm_idx'
      )
    `;
    expect(indexes).toHaveLength(2);
  });

  it('keeps money columns as bigint and points as integer', async () => {
    const rows = await prisma.$queryRaw<Array<{ table_name: string; column_name: string; data_type: string }>>`
      select table_name, column_name, data_type from information_schema.columns
      where (table_name = 'Booking' and column_name in ('subtotalKobo', 'commissionKobo'))
         or (table_name = 'PointsLedger' and column_name = 'delta')
    `;

    const byColumn = new Map(rows.map((row) => [`${row.table_name}.${row.column_name}`, row.data_type]));
    expect(byColumn.get('Booking.subtotalKobo')).toBe('bigint');
    expect(byColumn.get('Booking.commissionKobo')).toBe('bigint');
    expect(byColumn.get('PointsLedger.delta')).toBe('integer');
  });
});
