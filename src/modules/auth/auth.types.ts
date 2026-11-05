import type {
  Admin,
  Guest,
  Partner,
  PartnerStaff,
} from '../../generated/prisma/client.js';

/**
 * Roles that may appear in `app_metadata.role` (ARCHITECTURE.md 8). The backend is
 * the only writer; users cannot edit `app_metadata`.
 */
export const CLAIM_ROLES = ['guest', 'partner', 'partner_staff', 'admin'] as const;

export type ClaimRole = (typeof CLAIM_ROLES)[number];

/**
 * Roles as API.md documents them. `partner` covers every partner-side login, so the
 * claim values `partner` and `partner_staff` both map to it.
 */
export const API_ROLES = ['guest', 'partner', 'admin'] as const;

export type ApiRole = (typeof API_ROLES)[number];

export function isClaimRole(value: unknown): value is ClaimRole {
  return typeof value === 'string' && (CLAIM_ROLES as readonly string[]).includes(value);
}

export function apiRoleOfClaim(role: ClaimRole): ApiRole {
  if (role === 'admin') {
    return 'admin';
  }
  if (role === 'guest') {
    return 'guest';
  }
  return 'partner';
}

/** The minimum a verifier must return. Nothing else from the token is trusted. */
export interface AccessTokenClaims {
  /** `sub` — the Supabase auth user id. */
  readonly subject: string;
  readonly email: string | null;
  readonly claimRole: ClaimRole | null;
  /** Unix seconds, for diagnostics only; `jose` already rejected expired tokens. */
  readonly expiresAt: number;
}

/**
 * Seam for the JWT method (ARCHITECTURE.md 8) and for tests, which replace this
 * with a decoder for plain JSON tokens (TESTING.md 4).
 */
export type TokenVerifier = (token: string) => Promise<AccessTokenClaims>;

interface ActorBase {
  readonly claims: AccessTokenClaims;
  readonly apiRole: ApiRole;
}

export interface GuestActor extends ActorBase {
  readonly apiRole: 'guest';
  readonly role: 'guest';
  readonly guest: Guest;
}

export interface PartnerActor extends ActorBase {
  readonly apiRole: 'partner';
  readonly role: 'partner' | 'partner_staff';
  readonly staff: PartnerStaff & { readonly partner: Partner };
}

export interface AdminActor extends ActorBase {
  readonly apiRole: 'admin';
  readonly role: 'admin';
  readonly admin: Admin;
}

export type Actor = GuestActor | PartnerActor | AdminActor;

/** Maps an actor to the `AuditLog.actorType` column. */
export function auditActorTypeOf(actor: Actor): 'GUEST' | 'PARTNER_STAFF' | 'ADMIN' {
  if (actor.role === 'admin') {
    return 'ADMIN';
  }
  return actor.role === 'guest' ? 'GUEST' : 'PARTNER_STAFF';
}

/** The database row id used as `AuditLog.actorId`. */
export function auditActorIdOf(actor: Actor): string {
  if (actor.role === 'admin') {
    return actor.admin.id;
  }
  return actor.role === 'guest' ? actor.guest.id : actor.staff.id;
}
