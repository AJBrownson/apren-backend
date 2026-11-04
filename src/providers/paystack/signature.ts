import { createHmac, timingSafeEqual } from 'node:crypto';

/** Paystack signs the raw webhook body with HMAC SHA512 using the secret key. */
export function signPaystackPayload(rawBody: Buffer, secretKey: string): string {
  return createHmac('sha512', secretKey).update(rawBody).digest('hex');
}

/** Constant-time comparison, so a wrong signature cannot be brute forced by timing. */
export function verifyPaystackSignature(
  rawBody: Buffer,
  signature: string | undefined,
  secretKey: string,
): boolean {
  if (signature === undefined || signature.length === 0) {
    return false;
  }

  const expected = Buffer.from(signPaystackPayload(rawBody, secretKey), 'utf8');
  const received = Buffer.from(signature.trim().toLowerCase(), 'utf8');

  if (expected.length !== received.length) {
    return false;
  }
  return timingSafeEqual(expected, received);
}
