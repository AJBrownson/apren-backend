import 'dotenv/config';
import { Client } from 'pg';
import { applyMigrations, defaultMigrationsDir } from '../../src/database/migrate.js';

/** The dedicated local database used by the integration suite (TESTING.md 3). */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (url === undefined || url.trim() === '') {
    throw new Error(
      'TEST_DATABASE_URL is required for integration tests. Run `npm run db:local:init` and point it at the local seven_test database.',
    );
  }
  return url;
}

async function resetPublicSchema(url: string): Promise<void> {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 15_000 });
  await client.connect();
  try {
    await client.query('drop schema if exists public cascade');
    await client.query('create schema public');
  } finally {
    await client.end();
  }
}

/**
 * Runs every integration test against one freshly migrated local database. Real
 * Postgres, real constraints and RLS: the bugs this suite exists to catch only
 * appear there. The suite runs one worker, so a single database is safe.
 */
export async function setup(): Promise<void> {
  const url = testDatabaseUrl();
  await resetPublicSchema(url);
  await applyMigrations(url, { migrationsDir: defaultMigrationsDir() });
}

/** Best effort: the schema reset at the start of the next run is what matters. */
export async function teardown(): Promise<void> {
  try {
    await resetPublicSchema(testDatabaseUrl());
  } catch {
    // The next setup resets anyway.
  }
}
