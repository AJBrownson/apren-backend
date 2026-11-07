import 'dotenv/config';
import { z } from 'zod';

export const LOG_LEVELS = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];

const optionalString = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().min(1).optional(),
);

const optionalUrl = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.url().optional(),
);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),

  DATABASE_URL: z.string().min(1),
  DIRECT_URL: optionalString,

  SUPABASE_URL: z.url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  SUPABASE_JWT_SECRET: optionalString,
  /** Public bucket used for listing images (ARCHITECTURE.md 2). */
  SUPABASE_STORAGE_BUCKET: z.string().trim().min(1).default('listing-images'),

  PAYSTACK_SECRET_KEY: z.string().min(1),
  PAYSTACK_CALLBACK_URL: z.url(),

  OPENAI_API_KEY: optionalString,
  OPENAI_MODEL: z.string().min(1).default('gpt-4o-mini'),

  RESEND_API_KEY: optionalString,
  EMAIL_FROM: optionalString,

  VAPID_PUBLIC_KEY: optionalString,
  VAPID_PRIVATE_KEY: optionalString,
  VAPID_SUBJECT: optionalString,

  SENTRY_DSN: optionalUrl,
  CORS_ORIGINS: z.string().min(1).default('http://localhost:5173'),

  TEST_DATABASE_URL: optionalString,
});

export interface AppConfig {
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly isTest: boolean;
  readonly isProduction: boolean;
  readonly port: number;
  readonly logLevel: LogLevel;
  readonly databaseUrl: string;
  readonly directUrl: string;
  readonly supabaseUrl: string;
  readonly supabaseJwksUrl: string;
  readonly supabaseServiceRoleKey: string;
  readonly supabaseJwtSecret: string | null;
  readonly storage: {
    readonly bucket: string;
  };
  readonly paystack: {
    readonly secretKey: string;
    readonly callbackUrl: string;
  };
  readonly openai: {
    readonly apiKey: string | null;
    readonly model: string;
  };
  readonly email: {
    readonly resendApiKey: string | null;
    readonly from: string | null;
  };
  readonly push: {
    readonly publicKey: string | null;
    readonly privateKey: string | null;
    readonly subject: string | null;
  };
  readonly sentryDsn: string | null;
  readonly corsOrigins: readonly string[];
  readonly testDatabaseUrl: string | null;
}

/**
 * Values the test suite needs so unit and integration tests run without real
 * secrets. NODE_ENV=test swaps every external provider for a fake (TESTING.md 4),
 * so these values are never used to call a real service.
 */
const TEST_DEFAULTS: Partial<NodeJS.ProcessEnv> = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
  PAYSTACK_SECRET_KEY: 'sk_test_fake',
  PAYSTACK_CALLBACK_URL: 'http://localhost:3000/v1/payments/callback',
  CORS_ORIGINS: 'http://localhost:3000',
};

function splitCorsOrigins(value: string): string[] {
  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

/**
 * Parses and validates the environment. Throws immediately with every problem
 * listed, so a misconfigured deploy never starts serving traffic.
 */
export function parseEnv(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const isTest = source.NODE_ENV === 'test';
  const input = isTest ? { ...TEST_DEFAULTS, ...source } : source;
  const parsed = envSchema.safeParse(input);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const env = parsed.data;
  const databaseUrl = env.DATABASE_URL;
  const corsOrigins = splitCorsOrigins(env.CORS_ORIGINS);

  if (corsOrigins.length === 0) {
    throw new Error('Invalid environment configuration: CORS_ORIGINS must list at least one origin');
  }

  const supabaseUrl = env.SUPABASE_URL.replace(/\/+$/, '');

  return {
    nodeEnv: env.NODE_ENV,
    isTest,
    isProduction: env.NODE_ENV === 'production',
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    databaseUrl,
    directUrl: env.DIRECT_URL ?? databaseUrl,
    supabaseUrl,
    supabaseJwksUrl: `${supabaseUrl}/auth/v1/.well-known/jwks.json`,
    supabaseServiceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
    supabaseJwtSecret: env.SUPABASE_JWT_SECRET ?? null,
    storage: {
      bucket: env.SUPABASE_STORAGE_BUCKET,
    },
    paystack: {
      secretKey: env.PAYSTACK_SECRET_KEY,
      callbackUrl: env.PAYSTACK_CALLBACK_URL,
    },
    openai: {
      apiKey: env.OPENAI_API_KEY ?? null,
      model: env.OPENAI_MODEL,
    },
    email: {
      resendApiKey: env.RESEND_API_KEY ?? null,
      from: env.EMAIL_FROM ?? null,
    },
    push: {
      publicKey: env.VAPID_PUBLIC_KEY ?? null,
      privateKey: env.VAPID_PRIVATE_KEY ?? null,
      subject: env.VAPID_SUBJECT ?? null,
    },
    sentryDsn: env.SENTRY_DSN ?? null,
    corsOrigins,
    testDatabaseUrl: env.TEST_DATABASE_URL ?? null,
  };
}

/** Validated configuration for this process. Fails fast on the first import. */
export const config: AppConfig = parseEnv();
