/**
 * Supabase admin seam (ARCHITECTURE.md 8). Roles are written to `app_metadata`
 * server-side only; email verification is read from Supabase, never from the client.
 */
export type ActorRole = 'guest' | 'partner' | 'partner_staff' | 'admin';

export interface SupabaseUser {
  readonly id: string;
  readonly email: string | null;
  readonly emailConfirmedAt: string | null;
  readonly appMetadata: Record<string, unknown>;
}

export interface CreateSupabaseUserInput {
  readonly email: string;
  readonly fullName?: string;
}

/**
 * Raised when the email already has a Supabase auth user. Callers turn this into a
 * 409 so an invitation never silently takes over an existing login.
 */
export class SupabaseEmailInUseError extends Error {
  constructor(email: string) {
    super(`A Supabase user already exists for ${email}`);
    this.name = 'SupabaseEmailInUseError';
  }
}

export interface SignedUpload {
  readonly path: string;
  readonly signedUrl: string;
  readonly token: string;
}

export interface SupabaseAdminProvider {
  getUser(authUserId: string): Promise<SupabaseUser | null>;
  setRole(authUserId: string, role: ActorRole): Promise<void>;
  /** Creates an email-confirmed user without a password (they sign in by magic link). */
  createUser(input: CreateSupabaseUserInput): Promise<SupabaseUser>;
  createSignedUploadUrl(bucket: string, path: string): Promise<SignedUpload>;
  /** Public read URL for an object in a public bucket (no network call). */
  publicUrl(bucket: string, path: string): string;
}
