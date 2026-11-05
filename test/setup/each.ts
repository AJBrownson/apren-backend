import { afterEach, beforeEach } from 'vitest';
import { clock } from '../../src/lib/time.js';
import { databaseUrlForWorker, TEST_WORKER_COUNT } from './global.js';

/**
 * Every integration test file runs against a freshly truncated database in its own
 * worker database (TESTING.md 3). Environment is set before the test file imports
 * the app, so the Prisma client connects to the right database.
 */
const poolId = Number(process.env.VITEST_POOL_ID ?? '1');
const workerIndex = ((poolId - 1) % TEST_WORKER_COUNT) + 1;
const workerUrl = databaseUrlForWorker(workerIndex);

process.env.DATABASE_URL = workerUrl;
process.env.DIRECT_URL = workerUrl;
process.env.NODE_ENV = 'test';

beforeEach(async () => {
  clock.reset();
  const { truncateAllTables } = await import('../helpers/db.js');
  await truncateAllTables();
  const { resetSettingsCaches } = await import('../../src/modules/settings/settings.service.js');
  resetSettingsCaches();
});

afterEach(() => {
  clock.reset();
});
