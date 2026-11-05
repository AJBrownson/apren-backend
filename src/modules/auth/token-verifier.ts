import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import { AppError } from '../../lib/errors.js';
import { isClaimRole, type AccessTokenClaims, type TokenVerifier } from './auth.types.js';

/** Supabase access tokens are audience `authenticated`; anon and service keys are not. */
const SUPABASE_AUDIENCE = 'authenticated';

export interface AccessTokenVerifierOptions {
  /** Project URL, without a trailing slash; the token issuer is `<url>/auth/v1`. */
  readonly supabaseUrl: string;
  /** `<url>/auth/v1/.well-known/jwks.json`, used when no legacy secret is configured. */
  readonly jwksUrl: string;
  /** Legacy HS256 secret. When present it wins over JWKS. */
  readonly jwtSecret: string | null;
}

function claimRoleFrom(payload: JWTPayload): AccessTokenClaims['claimRole'] {
  const appMetadata = payload['app_metadata'];
  if (typeof appMetadata !== 'object' || appMetadata === null || Array.isArray(appMetadata)) {
    return null;
  }
  const role = (appMetadata as Record<string, unknown>)['role'];
  return isClaimRole(role) ? role : null;
}

/**
 * Verifies a Supabase access token and exposes the claims the backend trusts.
 * `app_metadata` is the only source of the role; `user_metadata` is user editable and
 * is never read (ARCHITECTURE.md 8). Every failure becomes a plain 401 so callers
 * cannot learn why a token was rejected.
 */
export function createAccessTokenVerifier(options: AccessTokenVerifierOptions): TokenVerifier {
  const issuer = `${options.supabaseUrl.replace(/\/+$/, '')}/auth/v1`;
  const secret = options.jwtSecret;

  const key: JWTVerifyGetKey | Uint8Array =
    secret !== null
      ? new TextEncoder().encode(secret)
      : createRemoteJWKSet(new URL(options.jwksUrl), { cacheMaxAge: 600_000 });

  return async (token: string): Promise<AccessTokenClaims> => {
    let payload: JWTPayload;
    try {
      const verified = await jwtVerify(token, key, {
        issuer,
        audience: SUPABASE_AUDIENCE,
        // Pin the algorithm only for the shared secret. With JWKS, `jose` selects a
        // key by `kid` and refuses algorithm/key mismatches itself.
        ...(secret !== null ? { algorithms: ['HS256'] } : {}),
      });
      payload = verified.payload;
    } catch {
      throw new AppError('UNAUTHENTICATED', 401, { reason: 'invalid_token' });
    }

    if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
      throw new AppError('UNAUTHENTICATED', 401, { reason: 'invalid_token' });
    }

    const email = payload['email'];

    return {
      subject: payload.sub,
      email: typeof email === 'string' ? email.trim().toLowerCase() : null,
      claimRole: claimRoleFrom(payload),
      expiresAt: payload.exp ?? 0,
    };
  };
}
