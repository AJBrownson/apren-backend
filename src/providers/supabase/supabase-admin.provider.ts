/**
 * Supabase admin seam (ARCHITECTURE.md 8). Roles are written to `app_metadata`
 * server-side only; email verification is read from Supabase, never from the client.
 */
export type ActorRole = 'guest' | 'partner' | 'admin';

export interface SupabaseUser {
  readonly id: string;
  readonly email: string | null;
  readonly emailConfirmedAt: string | null;
  readonly appMetadata: Record<string, unknown>;
}

export interface SignedUpload {
  readonly path: string;
  readonly signedUrl: string;
  readonly token: string;
}

export interface SupabaseAdminProvider {
  getUser(authUserId: string): Promise<SupabaseUser | null>;
  setRole(authUserId: string, role: ActorRole): Promise<void>;
  createSignedUploadUrl(bucket: string, path: string): Promise<SignedUpload>;
}
