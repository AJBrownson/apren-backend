import 'dotenv/config';
import { prisma } from '../src/lib/prisma.js';
import { seedSearchListings } from '../src/modules/search/search.seed.js';

/**
 * Seeds 500 approved listings (stays, dining, experiences) with translations and
 * inventory rows for local search testing and p95 benchmarking (PHASES.md Phase 5).
 *
 *   npm run db:seed:search
 */
async function main(): Promise<void> {
  try {
    const result = await seedSearchListings(prisma, { count: 500 });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`seed-search failed: ${message}\n`);
  process.exitCode = 1;
});
