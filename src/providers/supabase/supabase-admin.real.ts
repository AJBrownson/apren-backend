import type {
  ActorRole,
  CreateSupabaseUserInput,
  SignedUpload,
  SupabaseAdminProvider,
  SupabaseUser,
} from './supabase-admin.provider.js';
import { SupabaseEmailInUseError } from './supabase-admin.provider.js';

interface SupabaseUserResponse {
  readonly id?: unknown;
  readonly email?: unknown;
  readonly email_confirmed_at?: unknown;
  readonly app_metadata?: unknown;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Supabase admin client (service role), over the GoTrue REST API. The service role
 * key never leaves this module and is never logged.
 */
export class SupabaseAdminClient implements SupabaseAdminProvider {
  constructor(
    private readonly projectUrl: string,
    private readonly serviceRoleKey: string,
  ) {}

  private get authBaseUrl(): string {
    return `${this.projectUrl.replace(/\/+$/, '')}/auth/v1/admin`;
  }

  private headers(): Record<string, string> {
    return {
      apikey: this.serviceRoleKey,
      authorization: `Bearer ${this.serviceRoleKey}`,
      'content-type': 'application/json',
    };
  }

  private toUser(body: unknown): SupabaseUser {
    const raw = asRecord(body) as SupabaseUserResponse;
    return {
      id: typeof raw.id === 'string' ? raw.id : '',
      email: typeof raw.email === 'string' ? raw.email.toLowerCase() : null,
      emailConfirmedAt:
        typeof raw.email_confirmed_at === 'string' ? raw.email_confirmed_at : null,
      appMetadata: asRecord(raw.app_metadata),
    };
  }

  async getUser(authUserId: string): Promise<SupabaseUser | null> {
    const response = await fetch(`${this.authBaseUrl}/users/${encodeURIComponent(authUserId)}`, {
      headers: this.headers(),
    });

    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`Supabase admin getUser failed with status ${response.status}`);
    }

    return this.toUser(await response.json());
  }

  async setRole(authUserId: string, role: ActorRole): Promise<void> {
    const user = await this.getUser(authUserId);
    if (user === null) {
      throw new Error(`Supabase admin setRole: unknown auth user ${authUserId}`);
    }

    // Merge instead of replacing: `app_metadata` also carries GoTrue's provider data.
    const response = await fetch(`${this.authBaseUrl}/users/${encodeURIComponent(authUserId)}`, {
      method: 'PUT',
      headers: this.headers(),
      body: JSON.stringify({ app_metadata: { ...user.appMetadata, role } }),
    });

    if (!response.ok) {
      throw new Error(`Supabase admin setRole failed with status ${response.status}`);
    }
  }

  async createUser(input: CreateSupabaseUserInput): Promise<SupabaseUser> {
    const response = await fetch(`${this.authBaseUrl}/users`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        email: input.email,
        email_confirm: true,
        ...(input.fullName === undefined ? {} : { user_metadata: { full_name: input.fullName } }),
      }),
    });

    if (!response.ok) {
      if (response.status === 409 || response.status === 422) {
        throw new SupabaseEmailInUseError(input.email);
      }
      throw new Error(`Supabase admin createUser failed with status ${response.status}`);
    }

    return this.toUser(await response.json());
  }

  createSignedUploadUrl(_bucket: string, _path: string): Promise<SignedUpload> {
    return Promise.reject(new Error('Supabase signed uploads are implemented in Phase 3'));
  }
}
