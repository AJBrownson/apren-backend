import { AppError } from '../../src/lib/errors.js';
import {
  isClaimRole,
  type AccessTokenClaims,
  type ClaimRole,
  type TokenVerifier,
} from '../../src/modules/auth/auth.types.js';

export interface TestActor {
  readonly authUserId: string;
  readonly email: string;
  readonly claimRole: ClaimRole;
  readonly token: string;
  readonly header: { readonly authorization: string };
}

export interface TestTokenInput {
  readonly sub: string;
  readonly email?: string | null;
  readonly role?: ClaimRole | null;
  /** Proves the backend never reads `user_metadata` (TESTING.md 6). */
  readonly userMetadataRole?: string;
}

/** Plain JSON tokens, base64url encoded. Not JWTs: tests never verify signatures. */
export function issueTestToken(input: TestTokenInput): string {
  const payload = {
    sub: input.sub,
    email: input.email ?? null,
    app_metadata: input.role === null || input.role === undefined ? {} : { role: input.role },
    ...(input.userMetadataRole === undefined
      ? {}
      : { user_metadata: { role: input.userMetadataRole } }),
  };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

/** Replaces `verifyAccessToken` in tests (TESTING.md 4). */
export function createTestVerifier(): TokenVerifier {
  return async (token: string): Promise<AccessTokenClaims> => {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Record<
        string,
        unknown
      >;
    } catch {
      throw new AppError('UNAUTHENTICATED', 401, { reason: 'invalid_token' });
    }

    const subject = payload['sub'];
    if (typeof subject !== 'string' || subject.length === 0) {
      throw new AppError('UNAUTHENTICATED', 401, { reason: 'invalid_token' });
    }

    const appMetadata = payload['app_metadata'];
    const role =
      typeof appMetadata === 'object' && appMetadata !== null && !Array.isArray(appMetadata)
        ? (appMetadata as Record<string, unknown>)['role']
        : undefined;
    const email = payload['email'];

    return {
      subject,
      email: typeof email === 'string' ? email.trim().toLowerCase() : null,
      claimRole: isClaimRole(role) ? role : null,
      expiresAt: 0,
    };
  };
}

export function testActor(input: {
  readonly authUserId: string;
  readonly email: string;
  readonly claimRole: ClaimRole;
}): TestActor {
  const token = issueTestToken({
    sub: input.authUserId,
    email: input.email,
    role: input.claimRole,
  });
  return {
    authUserId: input.authUserId,
    email: input.email,
    claimRole: input.claimRole,
    token,
    header: { authorization: `Bearer ${token}` },
  };
}
