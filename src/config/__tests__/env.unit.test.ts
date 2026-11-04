import { describe, expect, it } from 'vitest';
import { parseEnv } from '../env.js';

const validEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/seven',
  DIRECT_URL: 'postgresql://user:pass@localhost:5432/seven_direct',
  SUPABASE_URL: 'https://project.supabase.co/',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role',
  PAYSTACK_SECRET_KEY: 'sk_test_123',
  PAYSTACK_CALLBACK_URL: 'https://api.7even.ng/v1/payments/callback',
  CORS_ORIGINS: 'https://7even.ng, https://partner.7even.ng',
  LOG_LEVEL: 'debug',
};

describe('parseEnv', () => {
  it('parses a complete environment and trims values', () => {
    const config = parseEnv(validEnv);

    expect(config.databaseUrl).toBe(validEnv.DATABASE_URL);
    expect(config.directUrl).toBe(validEnv.DIRECT_URL);
    expect(config.corsOrigins).toEqual(['https://7even.ng', 'https://partner.7even.ng']);
    expect(config.supabaseUrl).toBe('https://project.supabase.co');
    expect(config.supabaseJwksUrl).toBe(
      'https://project.supabase.co/auth/v1/.well-known/jwks.json',
    );
    expect(config.logLevel).toBe('debug');
    expect(config.isProduction).toBe(false);
    expect(config.openai.apiKey).toBeNull();
  });

  it('fails fast and names every missing variable', () => {
    expect(() => parseEnv({ NODE_ENV: 'production' })).toThrowError(
      /DATABASE_URL.*SUPABASE_URL.*PAYSTACK_SECRET_KEY/s,
    );
  });

  it('falls back to the pooled URL as the direct URL when DIRECT_URL is absent', () => {
    const { DIRECT_URL: _ignored, ...withoutDirect } = validEnv;
    expect(parseEnv(withoutDirect).directUrl).toBe(validEnv.DATABASE_URL);
  });

  it('treats empty optional values as absent', () => {
    const config = parseEnv({ ...validEnv, SUPABASE_JWT_SECRET: '', SENTRY_DSN: '  ' });
    expect(config.supabaseJwtSecret).toBeNull();
    expect(config.sentryDsn).toBeNull();
  });

  it('applies fake only values for the test environment', () => {
    const config = parseEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/seven_test_1',
    });

    expect(config.isTest).toBe(true);
    expect(config.supabaseServiceRoleKey).toBe('test-service-role-key');
    expect(config.paystack.secretKey).toBe('sk_test_fake');
  });

  it('rejects invalid urls and unknown node environments', () => {
    expect(() => parseEnv({ ...validEnv, SUPABASE_URL: 'not-a-url' })).toThrow(
      /SUPABASE_URL/,
    );
    expect(() => parseEnv({ ...validEnv, NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
  });

  it('rejects an empty CORS allowlist', () => {
    expect(() => parseEnv({ ...validEnv, CORS_ORIGINS: ' , ' })).toThrow(/CORS_ORIGINS/);
  });
});
