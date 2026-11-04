import 'dotenv/config';
import { Client } from 'pg';
import { applyMigrations, defaultMigrationsDir } from '../../src/database/migrate.js';

export const TEST_DB_PREFIX = 'seven_test_';
/** Must match `maxWorkers` in vitest.config.ts (integration project). */
export const TEST_WORKER_COUNT = 2;

function baseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (url === undefined || url.trim() === '') {
    throw new Error(
      'TEST_DATABASE_URL is required for integration tests. Point it at a Postgres database this role can create databases on.',
    );
  }
  return url;
}

/** One database per Vitest worker, derived from TEST_DATABASE_URL. */
export function databaseUrlForWorker(index: number, base: string = baseUrl()): string {
  const url = new URL(base);
  url.pathname = `/${TEST_DB_PREFIX}${String(index)}`;
  return url.toString();
}

export function databaseNameForWorker(index: number): string {
  return `${TEST_DB_PREFIX}${String(index)}`;
}

async function withClient<T>(url: string, run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 15_000 });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/**
 * Creates the worker database if it does not exist yet. The connection pooler keeps
 * sessions open, so databases are never dropped here; their `public` schema is reset
 * instead, which gives the same clean slate without needing zero connections.
 */
async function ensureDatabase(admin: Client, name: string): Promise<void> {
  try {
    await admin.query(`create database "${name}"`);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code !== '42P04') {
      throw error;
    }
  }
}

async function resetPublicSchema(url: string): Promise<void> {
  await withClient(url, async (client) => {
    await client.query('drop schema if exists public cascade');
    await client.query('create schema public');
  });
}

/**
 * Gives every worker a freshly migrated database (TESTING.md 3). Real Postgres,
 * real constraints and RLS: the bugs this suite exists to catch only appear there.
 */
export async function setup(): Promise<void> {
  const base = baseUrl();
  const adminUrl = new URL(base);
  adminUrl.pathname = '/postgres';

  await withClient(adminUrl.toString(), async (admin) => {
    for (let index = 1; index <= TEST_WORKER_COUNT; index += 1) {
      await ensureDatabase(admin, databaseNameForWorker(index));
    }
  });

  for (let index = 1; index <= TEST_WORKER_COUNT; index += 1) {
    const url = databaseUrlForWorker(index, base);
    await resetPublicSchema(url);
    await applyMigrations(url, { migrationsDir: defaultMigrationsDir() });
  }
}

/** Best effort: the schema reset at the start of the next run is what matters. */
export async function teardown(): Promise<void> {
  const base = process.env.TEST_DATABASE_URL;
  if (base === undefined || base.trim() === '') {
    return;
  }
  for (let index = 1; index <= TEST_WORKER_COUNT; index += 1) {
    try {
      await withClient(databaseUrlForWorker(index, base), async (client) => {
        await client.query('drop schema if exists public cascade');
        await client.query('create schema public');
      });
    } catch {
      // A pooler connection may still be closing. The next setup resets anyway.
    }
  }
}
