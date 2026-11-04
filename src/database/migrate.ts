import 'dotenv/config';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

/**
 * Applies the SQL migrations in `prisma/migrations` in order and records them in
 * `_prisma_migrations` exactly as `prisma migrate deploy` would (same table, same
 * sha256 checksums), so a later Prisma run sees them as applied.
 *
 * Why this exists: Prisma Migrate takes a Postgres advisory lock that the Supabase
 * connection pooler cannot hold across its server sessions, so `migrate deploy`
 * times out with P1002 even though the DDL itself succeeds. This runner applies one
 * migration per transaction with no advisory lock. It is what `npm run db:deploy`
 * and the test suite use. On a direct (non-pooled) connection, `npm run
 * db:deploy:prisma` works too, and either can follow the other.
 */
const CREATE_MIGRATIONS_TABLE = `
  create table if not exists "_prisma_migrations" (
    "id" varchar(36) primary key not null,
    "checksum" varchar(64) not null,
    "finished_at" timestamptz,
    "migration_name" varchar(255) not null,
    "logs" text,
    "rolled_back_at" timestamptz,
    "started_at" timestamptz not null default now(),
    "applied_steps_count" integer not null default 0
  )
`;

export interface ApplyMigrationsOptions {
  readonly migrationsDir: string;
  readonly onProgress?: (message: string) => void;
}

interface AppliedMigrationRow {
  readonly migration_name: string;
  readonly checksum: string;
  readonly finished_at: Date | null;
}

/** Returns the names of migrations applied by this call. Already applied ones are skipped. */
export async function applyMigrations(
  connectionString: string,
  options: ApplyMigrationsOptions,
): Promise<string[]> {
  const progress = options.onProgress ?? (() => undefined);
  const client = new Client({ connectionString, connectionTimeoutMillis: 15_000 });
  await client.connect();

  const appliedNow: string[] = [];

  try {
    await client.query(CREATE_MIGRATIONS_TABLE);

    const entries = await readdir(options.migrationsDir, { withFileTypes: true });
    const migrationNames = entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    const history = await client.query<AppliedMigrationRow>(
      'select migration_name, checksum, finished_at from "_prisma_migrations"',
    );
    const byName = new Map(history.rows.map((row) => [row.migration_name, row]));

    for (const name of migrationNames) {
      const sql = await readFile(join(options.migrationsDir, name, 'migration.sql'), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const recorded = byName.get(name);

      if (recorded !== undefined) {
        if (recorded.finished_at === null) {
          throw new Error(
            `Migration ${name} was started but never finished. Fix the database state before deploying.`,
          );
        }
        if (recorded.checksum !== checksum) {
          throw new Error(
            `Migration ${name} changed after it was applied. Migrations are forward only: add a new one.`,
          );
        }
        continue;
      }

      progress(`Applying migration ${name}`);

      // One transaction per migration: a failure leaves the database on the
      // previous migration, never half way through a new one.
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query(
          `insert into "_prisma_migrations"
             ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
           values (gen_random_uuid()::text, $1, now(), $2, 1)`,
          [checksum, name],
        );
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw new Error(
          `Migration ${name} failed: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }

      appliedNow.push(name);
    }
  } finally {
    await client.end();
  }

  return appliedNow;
}

/** Default location of the migration folders, whether this runs from src or dist. */
export function defaultMigrationsDir(): string {
  return resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'prisma', 'migrations');
}

async function main(): Promise<void> {
  const connectionString = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (connectionString === undefined || connectionString.trim() === '') {
    throw new Error('DATABASE_URL or DIRECT_URL must be set to deploy migrations');
  }

  const applied = await applyMigrations(connectionString, {
    migrationsDir: defaultMigrationsDir(),
    onProgress: (message) => process.stdout.write(`${message}\n`),
  });

  process.stdout.write(
    applied.length === 0 ? 'No pending migrations.\n' : `Applied ${applied.length} migration(s).\n`,
  );
}

const entryPoint = process.argv[1];
const isCli =
  entryPoint !== undefined && resolve(entryPoint) === fileURLToPath(import.meta.url);

if (isCli) {
  void main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
