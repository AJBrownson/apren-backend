import 'dotenv/config';
import { prisma } from '../src/lib/prisma.js';
import { AuditService } from '../src/modules/admin/audit.service.js';
import { LOCATION_SEED, NIGERIAN_STATES } from '../src/modules/locations/locations.data.js';
import { LocationsService } from '../src/modules/locations/locations.service.js';

/**
 * Seeds Nigerian states and major cities (PHASES.md Phase 2). Idempotent: run it
 * after adding rows to `locations.data.ts`, it only inserts what is missing.
 *
 *   npm run db:seed:locations
 */
async function main(): Promise<void> {
  const locations = new LocationsService(prisma, new AuditService(prisma));

  try {
    const result = await locations.seed();
    process.stdout.write(
      `${JSON.stringify(
        {
          states: NIGERIAN_STATES.length,
          seedRows: LOCATION_SEED.length,
          inserted: result.inserted,
          total: result.total,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`seed-locations failed: ${message}\n`);
  process.exitCode = 1;
});
