import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// Prisma CLI configuration (Prisma 7 keeps datasource URLs out of schema.prisma).
// DIRECT_URL is the session/direct connection used by migrations; DATABASE_URL is
// the runtime URL used by the API through the pg driver adapter.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? '',
  },
});
