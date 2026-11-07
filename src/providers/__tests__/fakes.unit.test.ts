import { describe, expect, it } from 'vitest';
import { FakeEmail } from '../email/email.fake.js';
import { FakeOpenAI } from '../openai/openai.fake.js';
import { FakePaystack } from '../paystack/paystack.fake.js';
import { FakePush } from '../push/push.fake.js';
import { FakeSupabaseAdmin } from '../supabase/supabase-admin.fake.js';

describe('FakeEmail', () => {
  it('records what would have been sent', async () => {
    const email = new FakeEmail();

    await email.send({ to: 'guest@example.com', subject: 'Booking confirmed', html: '<p>ok</p>' });

    expect(email.sent).toHaveLength(1);
    expect(email.sent[0]?.subject).toBe('Booking confirmed');
  });
});

describe('FakePush', () => {
  it('records what would have been delivered', async () => {
    const push = new FakePush();
    const subscription = { endpoint: 'https://push.example/1', keys: { p256dh: 'k', auth: 'a' } };

    await push.send(subscription, { title: 'Reminder', body: 'Check in tomorrow' });

    expect(push.sent).toHaveLength(1);
    expect(push.sent[0]?.payload.title).toBe('Reminder');
  });
});

describe('FakePaystack refunds', () => {
  it('creates a pending refund and can mark it processed', async () => {
    const paystack = new FakePaystack();

    const refund = await paystack.refundTransaction({
      reference: '7EV-TEST-9',
      amountKobo: 250_000n,
      reason: 'guest cancelled',
    });

    expect(refund.status).toBe('pending');
    expect(paystack.refunds).toHaveLength(1);
    expect(paystack.refundStatus(refund.providerRefundId)?.status).toBe('pending');

    paystack.simulateRefundProcessed(refund.providerRefundId);
    expect(paystack.refundStatus(refund.providerRefundId)?.status).toBe('processed');
  });

  it('fails loudly for references and refunds it never saw', async () => {
    const paystack = new FakePaystack();

    await expect(paystack.verifyTransaction('nope')).rejects.toThrow(/unknown reference/);
    expect(() => paystack.simulateRefundProcessed('nope')).toThrow(/unknown refund/);
    expect(() => paystack.simulateChargeSuccess('nope')).toThrow(/needs an amount/);
  });

  it('resolves the default account name when a test does not set one', async () => {
    const paystack = new FakePaystack();

    expect(await paystack.resolveAccount({ bankCode: '058', accountNumber: '0000000000' })).toEqual({
      accountName: 'TEST ACCOUNT NAME',
      accountNumber: '0000000000',
    });
  });
});

describe('FakeOpenAI', () => {
  it('returns a scripted Pidgin draft and records the input', async () => {
    const openai = new FakeOpenAI();
    openai.queueTranslation({ name: 'Beta Stay', description: 'Fine place for rest' });

    const draft = await openai.draftPidginTranslation({ name: 'Nice Stay', description: 'A good place' });

    expect(draft.name).toBe('Beta Stay');
    expect(openai.translationInputs).toHaveLength(1);
  });

  it('returns a scripted search result and records the input', async () => {
    const openai = new FakeOpenAI();
    openai.queueSearchResult({ vertical: 'STAY', state: 'Lagos' });

    const parsed = await openai.parseSearchQuery({
      query: 'hotel in Lagos',
      locale: 'en',
      today: '2026-12-18',
    });

    expect(parsed).toEqual({ vertical: 'STAY', state: 'Lagos' });
    expect(openai.searchInputs).toHaveLength(1);
    openai.reset();
    expect(openai.searchInputs).toHaveLength(0);
  });

  it('fails loudly when a translation or search was not scripted', async () => {
    await expect(
      new FakeOpenAI().draftPidginTranslation({ name: 'x', description: 'y' }),
    ).rejects.toThrow(/no scripted translation/);
    await expect(
      new FakeOpenAI().parseSearchQuery({ query: 'x', locale: 'en', today: '2026-12-18' }),
    ).rejects.toThrow(/no scripted search result/);
  });
});

describe('FakeSupabaseAdmin', () => {
  it('rejects a role write for an unknown user and exposes no role before one is set', async () => {
    const supabase = new FakeSupabaseAdmin([{ id: 'auth-1' }]);

    expect(supabase.roleOf('auth-1')).toBeUndefined();
    expect(supabase.roleOf('auth-2')).toBeUndefined();
    await expect(supabase.setRole('auth-2', 'partner')).rejects.toThrow(/unknown user/);
  });

  it('returns a usable signed upload', async () => {
    const upload = await new FakeSupabaseAdmin().createSignedUploadUrl('listings', 'partner-1/room.jpg');

    expect(upload.path).toBe('partner-1/room.jpg');
    expect(upload.signedUrl).toContain('partner-1/room.jpg');
    expect(upload.token).toBeTruthy();
  });
});
