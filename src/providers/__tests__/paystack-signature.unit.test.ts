import { describe, expect, it } from 'vitest';
import { signPaystackPayload, verifyPaystackSignature } from '../paystack/signature.js';

const SECRET = 'sk_test_signature_secret';

describe('Paystack webhook signatures', () => {
  it('accepts a signature made with the same secret and raw body', () => {
    const rawBody = Buffer.from(JSON.stringify({ event: 'charge.success' }), 'utf8');
    const signature = signPaystackPayload(rawBody, SECRET);

    expect(verifyPaystackSignature(rawBody, signature, SECRET)).toBe(true);
  });

  it('rejects a signature made with a different secret', () => {
    const rawBody = Buffer.from('{"event":"charge.success"}', 'utf8');
    const signature = signPaystackPayload(rawBody, 'sk_test_other');

    expect(verifyPaystackSignature(rawBody, signature, SECRET)).toBe(false);
  });

  it('rejects a body that changed after signing', () => {
    const rawBody = Buffer.from('{"amount":10000}', 'utf8');
    const signature = signPaystackPayload(rawBody, SECRET);

    expect(verifyPaystackSignature(Buffer.from('{"amount":1}', 'utf8'), signature, SECRET)).toBe(
      false,
    );
  });

  it('rejects a missing or empty signature', () => {
    const rawBody = Buffer.from('{}', 'utf8');
    expect(verifyPaystackSignature(rawBody, undefined, SECRET)).toBe(false);
    expect(verifyPaystackSignature(rawBody, '', SECRET)).toBe(false);
  });

  it('accepts an upper case signature from a proxy that re-cased the header', () => {
    const rawBody = Buffer.from('{}', 'utf8');
    const signature = signPaystackPayload(rawBody, SECRET).toUpperCase();

    expect(verifyPaystackSignature(rawBody, signature, SECRET)).toBe(true);
  });
});
