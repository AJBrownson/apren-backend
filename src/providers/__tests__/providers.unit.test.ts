import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../config/env.js';
import { createProviders } from '../index.js';
import { FakeEmail } from '../email/email.fake.js';
import { FakeOpenAI } from '../openai/openai.fake.js';
import { FakePaystack } from '../paystack/paystack.fake.js';
import { PaystackClient } from '../paystack/paystack.real.js';
import { FakePush } from '../push/push.fake.js';
import { FakeSupabaseAdmin } from '../supabase/supabase-admin.fake.js';

const testConfig = parseEnv({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/seven_test_1',
});

const productionConfig = parseEnv({
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/seven',
  SUPABASE_URL: 'https://project.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role',
  PAYSTACK_SECRET_KEY: 'sk_live_123',
  PAYSTACK_CALLBACK_URL: 'https://api.7even.ng/v1/payments/callback',
  CORS_ORIGINS: 'https://7even.ng',
});

describe('provider container', () => {
  it('uses fakes in the test environment', () => {
    const providers = createProviders(testConfig);

    expect(providers.paystack).toBeInstanceOf(FakePaystack);
    expect(providers.openai).toBeInstanceOf(FakeOpenAI);
    expect(providers.email).toBeInstanceOf(FakeEmail);
    expect(providers.push).toBeInstanceOf(FakePush);
    expect(providers.supabaseAdmin).toBeInstanceOf(FakeSupabaseAdmin);
  });

  it('uses the real clients outside tests', () => {
    expect(createProviders(productionConfig).paystack).toBeInstanceOf(PaystackClient);
  });
});

describe('FakePaystack', () => {
  it('records what the app asked Paystack to do', async () => {
    const paystack = new FakePaystack('sk_test_fake');
    const initialized = await paystack.initializeTransaction({
      email: 'guest@example.com',
      amountKobo: 3_500_000n,
      reference: '7EV-TEST-1',
      callbackUrl: 'https://7even.ng/callback',
      subaccountCode: 'ACCT_test',
      transactionChargeKobo: 525_000n,
      metadata: { bookingId: 'booking-1' },
    });

    expect(initialized.authorizationUrl).toContain('7EV-TEST-1');
    expect(paystack.initialized).toHaveLength(1);
    expect(paystack.initialized[0]?.transactionChargeKobo).toBe(525_000n);
  });

  it('reports a pending charge until the test simulates success', async () => {
    const paystack = new FakePaystack();
    await paystack.initializeTransaction({
      email: 'guest@example.com',
      amountKobo: 100_000n,
      reference: '7EV-TEST-2',
      callbackUrl: 'https://7even.ng/callback',
      subaccountCode: 'ACCT_test',
      transactionChargeKobo: 15_000n,
      metadata: {},
    });

    expect((await paystack.verifyTransaction('7EV-TEST-2')).status).toBe('pending');

    paystack.simulateChargeSuccess('7EV-TEST-2', { feeKobo: 1_500n });
    const verified = await paystack.verifyTransaction('7EV-TEST-2');
    expect(verified.status).toBe('success');
    expect(verified.feeKobo).toBe(1_500n);
  });

  it('fails a charge on request', async () => {
    const paystack = new FakePaystack();
    await paystack.initializeTransaction({
      email: 'guest@example.com',
      amountKobo: 100_000n,
      reference: '7EV-TEST-3',
      callbackUrl: 'https://7even.ng/callback',
      subaccountCode: 'ACCT_test',
      transactionChargeKobo: 15_000n,
      metadata: {},
    });

    paystack.simulateChargeFailed('7EV-TEST-3');
    expect((await paystack.verifyTransaction('7EV-TEST-3')).status).toBe('failed');
  });

  it('signs webhook bodies that its own verifier accepts', () => {
    const paystack = new FakePaystack('sk_test_fake');
    const body = paystack.chargeSuccessEvent({
      reference: '7EV-TEST-4',
      amountKobo: 3_500_000n,
      feeKobo: 52_500n,
      bookingId: 'booking-1',
    });
    const { body: rawBody, signature } = paystack.signedWebhook(body);

    expect(paystack.verifyWebhookSignature(rawBody, signature)).toBe(true);
    expect(JSON.parse(rawBody.toString('utf8'))).toMatchObject({ event: 'charge.success' });
  });

  it('resolves account names that a test can override', async () => {
    const paystack = new FakePaystack();
    paystack.setResolvedAccountName('0123456789', 'ADA OKAFOR');

    expect(
      await paystack.resolveAccount({ bankCode: '058', accountNumber: '0123456789' }),
    ).toEqual({ accountName: 'ADA OKAFOR', accountNumber: '0123456789' });
  });
});

describe('FakeSupabaseAdmin', () => {
  it('writes the role into app_metadata and tracks email verification', async () => {
    const supabase = new FakeSupabaseAdmin([{ id: 'auth-1', email: 'guest@example.com' }]);

    expect((await supabase.getUser('auth-1'))?.emailConfirmedAt).toBeNull();

    supabase.setEmailVerified('auth-1', true);
    await supabase.setRole('auth-1', 'guest');

    expect((await supabase.getUser('auth-1'))?.emailConfirmedAt).not.toBeNull();
    expect(supabase.roleOf('auth-1')).toBe('guest');
  });
});

describe('FakeOpenAI', () => {
  it('returns scripted output and records the input', async () => {
    const openai = new FakeOpenAI();
    openai.queueSearchResult({ state: 'Lagos', city: 'Lekki', vertical: 'STAY' });

    const result = await openai.parseSearchQuery({
      query: 'hotel for two in lekki tomorrow',
      locale: 'en',
      today: '2026-11-03',
    });

    expect(result).toEqual({ state: 'Lagos', city: 'Lekki', vertical: 'STAY' });
    expect(openai.searchInputs).toHaveLength(1);
  });

  it('fails loudly when a test forgot to script a response', async () => {
    await expect(
      new FakeOpenAI().parseSearchQuery({ query: 'x', locale: 'en', today: '2026-11-03' }),
    ).rejects.toThrow(/no scripted/);
  });
});
