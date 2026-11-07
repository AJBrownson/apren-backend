import { prisma } from '../../src/lib/prisma.js';

const EXCLUDED_TABLES = new Set(['_prisma_migrations']);

function quoteTable(name: string): string {
  return `"public"."${name.replaceAll('"', '""')}"`;
}

export async function listPublicTables(): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ tablename: string }>>`
    select tablename from pg_tables where schemaname = 'public' order by tablename
  `;
  return rows.map((row) => row.tablename).filter((name) => !EXCLUDED_TABLES.has(name));
}

/** Tables that would silently leak through the anon key. */
export async function tablesWithoutRls(): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ tablename: string }>>`
    select tablename from pg_tables
    where schemaname = 'public' and rowsecurity = false
    order by tablename
  `;
  return rows.map((row) => row.tablename).filter((name) => !EXCLUDED_TABLES.has(name));
}

export async function truncateAllTables(): Promise<void> {
  const tables = await listPublicTables();
  if (tables.length === 0) {
    return;
  }
  const sql = `TRUNCATE TABLE ${tables.map(quoteTable).join(', ')} RESTART IDENTITY CASCADE`;
  await prisma.$executeRawUnsafe(sql);
}

export async function constraintExists(table: string, constraint: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ exists: boolean }>>`
    select exists(
      select 1 from pg_constraint
      where conname = ${constraint} and conrelid = ${quoteTable(table)}::regclass
    ) as exists
  `;
  return rows[0]?.exists === true;
}
