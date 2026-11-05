import type { Express } from 'express';
import { createApp } from '../../src/app.js';
import { config } from '../../src/config/env.js';
import { prisma, type PrismaClient } from '../../src/lib/prisma.js';
import { createProviders, type Providers } from '../../src/providers/index.js';
import { FakeSupabaseAdmin } from '../../src/providers/supabase/supabase-admin.fake.js';
import { createServices, type Services } from '../../src/services.js';
import { createTestVerifier } from './auth.js';

export interface TestContext {
  readonly app: Express;
  readonly prisma: PrismaClient;
  readonly providers: Providers;
  readonly supabaseAdmin: FakeSupabaseAdmin;
  readonly services: Services;
}

/**
 * One app + service graph per test file, wired to the fake Supabase admin so a test
 * controls email verification and can assert the role claim that was written.
 */
export function createTestContext(): TestContext {
  const supabaseAdmin = new FakeSupabaseAdmin();
  const providers: Providers = { ...createProviders(config), supabaseAdmin };
  const services = createServices({ prisma, providers });
  const app = createApp({
    prisma,
    providers,
    services,
    tokenVerifier: createTestVerifier(),
    // The role matrix deliberately makes many unauthenticated calls.
    rateLimit: { windowMs: 60_000, limit: 10_000 },
  });

  return { app, prisma, providers, supabaseAdmin, services };
}
