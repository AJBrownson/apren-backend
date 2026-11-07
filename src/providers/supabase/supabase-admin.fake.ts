import { randomUUID } from 'node:crypto';
import type {
  ActorRole,
  CreateSupabaseUserInput,
  SignedUpload,
  SupabaseAdminProvider,
  SupabaseUser,
} from './supabase-admin.provider.js';
import { SupabaseEmailInUseError } from './supabase-admin.provider.js';

export interface FakeSupabaseUserInput {
  readonly id: string;
  readonly email?: string | null;
  readonly emailConfirmedAt?: string | null;
}

/**
 * In-memory Supabase admin. Tests control verification state and assert the role
 * that was written to `app_metadata`.
 */
export class FakeSupabaseAdmin implements SupabaseAdminProvider {
  private readonly users = new Map<string, SupabaseUser>();

  constructor(users: readonly FakeSupabaseUserInput[] = []) {
    for (const user of users) {
      this.addUser(user);
    }
  }

  addUser(input: FakeSupabaseUserInput): SupabaseUser {
    const user: SupabaseUser = {
      id: input.id,
      email: input.email?.toLowerCase() ?? null,
      emailConfirmedAt: input.emailConfirmedAt ?? null,
      appMetadata: {},
    };
    this.users.set(user.id, user);
    return user;
  }

  getUser(authUserId: string): Promise<SupabaseUser | null> {
    return Promise.resolve(this.users.get(authUserId) ?? null);
  }

  setRole(authUserId: string, role: ActorRole): Promise<void> {
    const user = this.users.get(authUserId);
    if (user === undefined) {
      return Promise.reject(new Error(`FakeSupabaseAdmin: unknown user ${authUserId}`));
    }
    this.users.set(authUserId, { ...user, appMetadata: { ...user.appMetadata, role } });
    return Promise.resolve();
  }

  createUser(input: CreateSupabaseUserInput): Promise<SupabaseUser> {
    const email = input.email.toLowerCase();
    const exists = [...this.users.values()].some((user) => user.email === email);
    if (exists) {
      return Promise.reject(new SupabaseEmailInUseError(email));
    }
    return Promise.resolve(
      this.addUser({ id: randomUUID(), email, emailConfirmedAt: new Date().toISOString() }),
    );
  }

  createSignedUploadUrl(bucket: string, path: string): Promise<SignedUpload> {
    return Promise.resolve({
      path,
      signedUrl: `https://supabase.test/storage/v1/object/upload/sign/${bucket}/${path}`,
      token: `token-${path}`,
    });
  }

  publicUrl(bucket: string, path: string): string {
    return `https://supabase.test/storage/v1/object/public/${bucket}/${path}`;
  }

  /** Test helper: marks (or unmarks) the email as verified. */
  setEmailVerified(authUserId: string, verified: boolean): void {
    const user = this.users.get(authUserId);
    if (user === undefined) {
      throw new Error(`FakeSupabaseAdmin: unknown user ${authUserId}`);
    }
    this.users.set(authUserId, {
      ...user,
      emailConfirmedAt: verified ? new Date().toISOString() : null,
    });
  }

  roleOf(authUserId: string): unknown {
    return this.users.get(authUserId)?.appMetadata.role;
  }
}
