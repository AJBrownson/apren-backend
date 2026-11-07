import { afterEach, beforeEach } from 'vitest';
import { clock } from '../../src/lib/time.js';
import { testDatabaseUrl } from './global.js';

/**
 * Every integration test file runs against the single local test database, which
 * the global setup resets and migrates (TESTING.md 3). Environment is set before
 * the test file imports the app, so the Prisma client connects to the right URL.
 */
const testUrl = testDatabaseUrl();

process.env.DATABASE_URL = testUrl;
process.env.DIRECT_URL = testUrl;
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
