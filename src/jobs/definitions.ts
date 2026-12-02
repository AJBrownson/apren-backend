import type { PrismaClient } from '../generated/prisma/client.js';
import type { Providers } from '../providers/index.js';
import type { AuditService } from '../modules/admin/audit.service.js';
import { createExtendInventoryJob } from './extend-inventory.job.js';
import { createPointsBalanceCheckJob } from './points-balance-check.job.js';
import type { JobDefinition } from './registry.js';
import { createTranslateListingJob } from './translate-listing.job.js';

export interface JobDeps {
  readonly prisma: PrismaClient;
  readonly providers: Providers;
  readonly audit: AuditService;
  readonly model: string;
}

/** The worker registers exactly this list. Tests can build the same list with fakes. */
export function createJobDefinitions(deps: JobDeps): JobDefinition[] {
  return [
    createTranslateListingJob(deps),
    createExtendInventoryJob(deps),
    createPointsBalanceCheckJob(deps),
  ];
}
