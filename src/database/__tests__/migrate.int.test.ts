import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { prisma } from '../../lib/prisma.js';
import { applyMigrations, defaultMigrationsDir } from '../migrate.js';

const databaseUrl = process.env.DATABASE_URL ?? '';

async function makeMigrationsDir(folder: string, sql: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'seven-migrations-'));
  await mkdir(join(dir, folder), { recursive: true });
  await writeFile(join(dir, folder, 'migration.sql'), sql, 'utf8');
  return dir;
}

async function migrationRow(name: string): Promise<{ checksum: string; finishedAt: Date | null } | undefined> {
  const rows = await prisma.$queryRaw<Array<{ checksum: string; finished_at: Date | null }>>`
    select checksum, finished_at from "_prisma_migrations" where migration_name = ${name}
  `;
  const row = rows[0];
  return row === undefined ? undefined : { checksum: row.checksum, finishedAt: row.finished_at };
}

describe('migration runner', () => {
  it('leaves an already migrated database untouched', async () => {
    const applied = await applyMigrations(databaseUrl, { migrationsDir: defaultMigrationsDir() });
    expect(applied).toEqual([]);
  });

  it('applies a new migration once and records a Prisma-compatible checksum', async () => {
    const folder = '99999999999999_probe';
    const dir = await makeMigrationsDir(
      folder,
      'create table "MigrationProbe" ("id" integer primary key);',
    );

    try {
      await expect(applyMigrations(databaseUrl, { migrationsDir: dir })).resolves.toEqual([folder]);
      await expect(applyMigrations(databaseUrl, { migrationsDir: dir })).resolves.toEqual([]);

      const row = await migrationRow(folder);
      expect(row?.checksum).toMatch(/^[0-9a-f]{64}$/);
      expect(row?.finishedAt).not.toBeNull();

      const tables = await prisma.$queryRaw<Array<{ name: string | null }>>`
        select to_regclass('public."MigrationProbe"')::text as name
      `;
      expect(tables[0]?.name).not.toBeNull();
    } finally {
      await prisma.$executeRawUnsafe('drop table if exists "MigrationProbe"');
      await prisma.$executeRawUnsafe(
        `delete from "_prisma_migrations" where migration_name = '${folder}'`,
      );
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses a migration whose file changed after it was applied', async () => {
    const folder = '99999999999998_changed';
    const dir = await makeMigrationsDir(
      folder,
      'create table "MigrationChanged" ("id" integer primary key);',
    );

    try {
      await applyMigrations(databaseUrl, { migrationsDir: dir });
      await writeFile(
        join(dir, folder, 'migration.sql'),
        'create table "MigrationChanged" ("id" integer primary key); -- edited later',
        'utf8',
      );

      await expect(applyMigrations(databaseUrl, { migrationsDir: dir })).rejects.toThrow(
        /changed after it was applied/,
      );
    } finally {
      await prisma.$executeRawUnsafe('drop table if exists "MigrationChanged"');
      await prisma.$executeRawUnsafe(
        `delete from "_prisma_migrations" where migration_name = '${folder}'`,
      );
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rolls a failing migration back and records nothing', async () => {
    const folder = '99999999999997_broken';
    const dir = await makeMigrationsDir(
      folder,
      'create table "MigrationBroken" ("id" integer primary key);\nselect 1 / 0;',
    );

    try {
      await expect(applyMigrations(databaseUrl, { migrationsDir: dir })).rejects.toThrow(
        /failed/,
      );
      await expect(migrationRow(folder)).resolves.toBeUndefined();

      const tables = await prisma.$queryRaw<Array<{ name: string | null }>>`
        select to_regclass('public."MigrationBroken"')::text as name
      `;
      expect(tables[0]?.name).toBeNull();
    } finally {
      await prisma.$executeRawUnsafe('drop table if exists "MigrationBroken"');
      await prisma.$executeRawUnsafe(
        `delete from "_prisma_migrations" where migration_name = '${folder}'`,
      );
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reports a migration that started but never finished', async () => {
    const folder = '99999999999996_unfinished';
    const dir = await makeMigrationsDir(folder, 'select 1;');

    try {
      await prisma.$executeRawUnsafe(
        `insert into "_prisma_migrations" (id, checksum, finished_at, migration_name, applied_steps_count)
         values (gen_random_uuid()::text, '${'0'.repeat(64)}', null, '${folder}', 0)`,
      );

      await expect(applyMigrations(databaseUrl, { migrationsDir: dir })).rejects.toThrow(
        /never finished/,
      );
    } finally {
      await prisma.$executeRawUnsafe(
        `delete from "_prisma_migrations" where migration_name = '${folder}'`,
      );
      await rm(dir, { recursive: true, force: true });
    }
  });
});
