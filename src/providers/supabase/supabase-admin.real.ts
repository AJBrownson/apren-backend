import type {
  ActorRole,
  SignedUpload,
  SupabaseAdminProvider,
  SupabaseUser,
} from './supabase-admin.provider.js';

/** Real Supabase admin client (service role). Implemented in Phase 1. */
export class SupabaseAdminClient implements SupabaseAdminProvider {
  constructor(private readonly projectUrl: string) {}

  getUser(_authUserId: string): Promise<SupabaseUser | null> {
    return Promise.reject(new Error(`Supabase admin getUser is implemented in Phase 1 (${this.projectUrl})`));
  }

  setRole(_authUserId: string, _role: ActorRole): Promise<void> {
    return Promise.reject(new Error('Supabase admin setRole is implemented in Phase 1'));
  }

  createSignedUploadUrl(_bucket: string, _path: string): Promise<SignedUpload> {
    return Promise.reject(new Error('Supabase signed uploads are implemented in Phase 3'));
  }
}
