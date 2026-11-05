import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '../../../lib/errors.js';
import { createAccessTokenVerifier } from '../token-verifier.js';

const SECRET = 'unit-test-secret-that-is-long-enough-for-hs256';
const SUPABASE_URL = 'https://project.test';
const ISSUER = `${SUPABASE_URL}/auth/v1`;

interface Hs256Options {
  readonly sub?: string;
  readonly email?: string;
  readonly appRole?: string;
  readonly userRole?: string;
  readonly issuer?: string;
  readonly audience?: string;
  readonly expiresIn?: string;
  readonly secret?: string;
  readonly withSubject?: boolean;
}

async function hs256Token(options: Hs256Options = {}): Promise<string> {
  const payload: Record<string, unknown> = {
    ...(options.email === undefined ? {} : { email: options.email }),
    ...(options.appRole === undefined ? {} : { app_metadata: { role: options.appRole } }),
    ...(options.userRole === undefined ? {} : { user_metadata: { role: options.userRole } }),
  };

  const token = new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(options.issuer ?? ISSUER)
    .setAudience(options.audience ?? 'authenticated')
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? '5m');

  if (options.withSubject !== false) {
    token.setSubject(options.sub ?? '11111111-1111-4111-8111-111111111111');
  }

  return token.sign(new TextEncoder().encode(options.secret ?? SECRET));
}

function hs256Verifier() {
  return createAccessTokenVerifier({
    supabaseUrl: SUPABASE_URL,
    jwksUrl: `${SUPABASE_URL}/auth/v1/.well-known/jwks.json`,
    jwtSecret: SECRET,
  });
}

async function expectUnauthenticated(promise: Promise<unknown>): Promise<void> {
  const error: unknown = await promise.catch((thrown: unknown) => thrown);
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe('UNAUTHENTICATED');
}

describe('createAccessTokenVerifier with HS256', () => {
  it('accepts a valid token and exposes the role from app_metadata', async () => {
    const claims = await hs256Verifier()(
      await hs256Token({ email: 'Guest@Example.com', appRole: 'guest' }),
    );

    expect(claims.subject).toBe('11111111-1111-4111-8111-111111111111');
    expect(claims.email).toBe('guest@example.com');
    expect(claims.claimRole).toBe('guest');
  });

  it('never reads the role from user_metadata', async () => {
    const claims = await hs256Verifier()(await hs256Token({ userRole: 'admin' }));

    expect(claims.claimRole).toBeNull();
  });

  it('rejects an expired token', async () => {
    await expectUnauthenticated(
      hs256Verifier()(await hs256Token({ appRole: 'guest', expiresIn: '-1m' })),
    );
  });

  it('rejects a token signed with another secret', async () => {
    await expectUnauthenticated(
      hs256Verifier()(
        await hs256Token({ appRole: 'guest', secret: 'the-wrong-secret-value-here' }),
      ),
    );
  });

  it('rejects a token from another issuer', async () => {
    await expectUnauthenticated(
      hs256Verifier()(await hs256Token({ appRole: 'guest', issuer: 'https://evil.test/auth/v1' })),
    );
  });

  it('rejects a non-user audience', async () => {
    await expectUnauthenticated(
      hs256Verifier()(await hs256Token({ appRole: 'guest', audience: 'anon' })),
    );
  });

  it('rejects a service_role key signed with the same secret', async () => {
    // Legacy service keys carry iss "supabase" and no app_metadata; both checks stop them.
    await expectUnauthenticated(
      hs256Verifier()(
        await hs256Token({ issuer: 'supabase', appRole: undefined, sub: 'service-role' }),
      ),
    );
  });

  it('rejects a token without a subject', async () => {
    await expectUnauthenticated(hs256Verifier()(await hs256Token({ withSubject: false })));
  });

  it('rejects a token that is not a JWT at all', async () => {
    await expectUnauthenticated(hs256Verifier()('not-a-jwt'));
  });
});

describe('createAccessTokenVerifier with JWKS', () => {
  let server: Server;
  let jwksUrl: string;
  let signRsa: (options: { role?: string; kid?: string }) => Promise<string> = () =>
    Promise.reject(new Error('not initialised'));

  beforeAll(async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const publicJwk = await exportJWK(publicKey);

    server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: [{ ...publicJwk, kid: 'key-1', alg: 'RS256', use: 'sig' }] }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    jwksUrl = `http://127.0.0.1:${address.port}/jwks.json`;

    signRsa = (options) => {
      const token = new SignJWT({
        ...(options.role === undefined ? {} : { app_metadata: { role: options.role } }),
      })
        .setProtectedHeader({ alg: 'RS256', kid: options.kid ?? 'key-1' })
        .setIssuer(ISSUER)
        .setAudience('authenticated')
        .setSubject('22222222-2222-4222-8222-222222222222')
        .setIssuedAt()
        .setExpirationTime('5m');
      return token.sign(privateKey);
    };
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  function jwksVerifier() {
    return createAccessTokenVerifier({ supabaseUrl: SUPABASE_URL, jwksUrl, jwtSecret: null });
  }

  it('accepts an asymmetric token whose kid is in the project JWKS', async () => {
    const claims = await jwksVerifier()(await signRsa({ role: 'admin' }));

    expect(claims.subject).toBe('22222222-2222-4222-8222-222222222222');
    expect(claims.claimRole).toBe('admin');
  });

  it('rejects a token whose kid is not published', async () => {
    await expectUnauthenticated(jwksVerifier()(await signRsa({ role: 'admin', kid: 'unknown' })));
  });
});
