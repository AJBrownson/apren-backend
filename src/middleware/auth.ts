import type { Request, RequestHandler } from 'express';
import type { AdminRole, StaffRole } from '../generated/prisma/client.js';
import { AppError } from '../lib/errors.js';
import type { ActorService } from '../modules/auth/actor.service.js';
import type {
  AccessTokenClaims,
  Actor,
  AdminActor,
  ApiRole,
  PartnerActor,
  TokenVerifier,
} from '../modules/auth/auth.types.js';

export interface VerifyTokenDeps {
  readonly verifier: TokenVerifier;
}

export interface AuthenticateDeps extends VerifyTokenDeps {
  readonly actors: ActorService;
}

function bearerToken(req: Request): string {
  const header = req.header('authorization');
  if (header === undefined) {
    throw new AppError('UNAUTHENTICATED', 401, { reason: 'missing_token' });
  }
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  const token = match?.[1];
  if (token === undefined) {
    throw new AppError('UNAUTHENTICATED', 401, { reason: 'malformed_authorization' });
  }
  return token;
}

/**
 * Verifies the Supabase access token and attaches the claims. Used by routes that
 * must run before an actor row exists (guest bootstrap).
 */
export function authenticateToken(deps: VerifyTokenDeps): RequestHandler {
  return async (req, _res, next) => {
    try {
      req.auth = await deps.verifier(bearerToken(req));
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Optional token verification for public routes that apply per-user limits when
 * signed in (e.g. `POST /v1/search/ai`). Requests without an Authorization header
 * proceed anonymously; requests with one are verified.
 */
export function optionalAuthenticateToken(deps: VerifyTokenDeps): RequestHandler {
  return async (req, _res, next) => {
    try {
      const header = req.header('authorization');
      if (header === undefined || header.trim() === '') {
        next();
        return;
      }
      req.auth = await deps.verifier(bearerToken(req));
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** Verifies the token and resolves the actor from Guest, PartnerStaff or Admin. */
export function authenticate(deps: AuthenticateDeps): RequestHandler {
  return async (req, _res, next) => {
    try {
      const claims = await deps.verifier(bearerToken(req));
      req.auth = claims;
      req.actor = await deps.actors.resolve(claims);
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Role guard. `partner` matches both partner-side claim values; see
 * `apiRoleOfClaim` (API.md: `partner` means any partner staff).
 */
export function requireRole(...roles: readonly ApiRole[]): RequestHandler {
  return (req, _res, next) => {
    const actor = req.actor;
    if (actor === undefined) {
      next(new AppError('UNAUTHENTICATED', 401, { reason: 'missing_token' }));
      return;
    }
    if (!roles.includes(actor.apiRole)) {
      next(new AppError('FORBIDDEN', 403, { reason: 'wrong_role' }));
      return;
    }
    next();
  };
}

/** Stricter admin guard for actions reserved to specific AdminRole values. */
export function requireAdminRole(...roles: readonly AdminRole[]): RequestHandler {
  return (req, _res, next) => {
    const actor = req.actor;
    if (actor === undefined) {
      next(new AppError('UNAUTHENTICATED', 401, { reason: 'missing_token' }));
      return;
    }
    if (actor.role !== 'admin' || !roles.includes(actor.admin.role)) {
      next(new AppError('FORBIDDEN', 403, { reason: 'wrong_admin_role' }));
      return;
    }
    next();
  };
}

/**
 * Partner-side role guard, applied after `requireRole('partner')`. The owner and
 * managers run the business; FRONT_DESK only reaches calendar and booking routes
 * (API.md), which is enforced when those routes land.
 */
export function requireStaffRole(...roles: readonly StaffRole[]): RequestHandler {
  return (req, _res, next) => {
    const actor = req.actor;
    if (actor === undefined) {
      next(new AppError('UNAUTHENTICATED', 401, { reason: 'missing_token' }));
      return;
    }
    if (actor.role !== 'partner' && actor.role !== 'partner_staff') {
      next(new AppError('FORBIDDEN', 403, { reason: 'wrong_role' }));
      return;
    }
    if (!roles.includes(actor.staff.role)) {
      next(new AppError('FORBIDDEN', 403, { reason: 'wrong_staff_role' }));
      return;
    }
    next();
  };
}

/** Controllers call these so TypeScript knows the middleware ran. */
export function requireClaims(req: Request): AccessTokenClaims {
  if (req.auth === undefined) {
    throw new AppError('UNAUTHENTICATED', 401, { reason: 'missing_token' });
  }
  return req.auth;
}

export function requireActor(req: Request): Actor {
  if (req.actor === undefined) {
    throw new AppError('UNAUTHENTICATED', 401, { reason: 'missing_token' });
  }
  return req.actor;
}

export function requireAdminActor(req: Request): AdminActor {
  const actor = requireActor(req);
  if (actor.role !== 'admin') {
    throw new AppError('FORBIDDEN', 403, { reason: 'wrong_role' });
  }
  return actor;
}

export function requireGuestActor(req: Request): Actor & { readonly role: 'guest' } {
  const actor = requireActor(req);
  if (actor.role !== 'guest') {
    throw new AppError('FORBIDDEN', 403, { reason: 'wrong_role' });
  }
  return actor;
}

export function requirePartnerActor(req: Request): PartnerActor {
  const actor = requireActor(req);
  if (actor.role !== 'partner' && actor.role !== 'partner_staff') {
    throw new AppError('FORBIDDEN', 403, { reason: 'wrong_role' });
  }
  return actor;
}
