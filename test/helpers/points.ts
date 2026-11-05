import { expect } from 'vitest';
import { prisma } from '../../src/lib/prisma.js';

/** Shared invariant from TESTING.md 5: the cached balance always equals the ledger sum. */
export async function expectBalanceConsistent(guestId: string): Promise<void> {
  const guest = await prisma.guest.findUniqueOrThrow({ where: { id: guestId } });
  const [row] = await prisma.$queryRaw<Array<{ total: bigint | null }>>`
    select coalesce(sum(delta), 0)::bigint as total
    from "PointsLedger"
    where "guestId" = ${guestId}::uuid
  `;

  expect(guest.pointsBalance).toBe(Number(row?.total ?? 0n));
}
