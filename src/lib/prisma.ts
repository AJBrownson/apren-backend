import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { config } from '../config/env.js';

export type { PrismaClient };

/**
 * Prisma 7 connects through a driver adapter (pg). The API owns one client, and one
 * connection pool, per process.
 */
export function createPrismaClient(connectionString: string = config.databaseUrl): PrismaClient {
  const adapter = new PrismaPg({ connectionString, max: 10 });
  return new PrismaClient({ adapter });
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma: PrismaClient = globalForPrisma.prisma ?? createPrismaClient();

// Keep a single client across tsx watch reloads in development.
if (!config.isProduction) {
  globalForPrisma.prisma = prisma;
}
