import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseEmailInUseError } from '../supabase/supabase-admin.provider.js';
import { SupabaseAdminClient } from '../supabase/supabase-admin.real.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const SERVICE_KEY = 'service-role-key-must-not-leak';

function client(): SupabaseAdminClient {
  return new SupabaseAdminClient('https://project.test/', SERVICE_KEY);
}

describe('SupabaseAdminClient.getUser', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('maps the GoTrue user and authenticates with the service role key', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        id: 'u1',
        email: 'Guest@Example.com',
        email_confirmed_at: '2026-11-04T09:00:00.000Z',
        app_metadata: { provider: 'email', role: 'guest' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const user = await client().getUser('u1');

    expect(user).toEqual({
      id: 'u1',
      email: 'guest@example.com',
      emailConfirmedAt: '2026-11-04T09:00:00.000Z',
      appMetadata: { provider: 'email', role: 'guest' },
    });

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://project.test/auth/v1/admin/users/u1');
    expect((init as RequestInit | undefined)?.headers).toMatchObject({
      apikey: SERVICE_KEY,
      authorization: `Bearer ${SERVICE_KEY}`,
    });
  });

  it('returns null when Supabase does not know the user', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ message: 'not found' }, 404)),
    );

    await expect(client().getUser('missing')).resolves.toBeNull();
  });

  it('throws without exposing the service role key', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ message: 'boom' }, 500)),
    );

    const error: unknown = await client()
      .getUser('u1')
      .catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('Supabase admin getUser failed with status 500');
    expect((error as Error).message).not.toContain(SERVICE_KEY);
  });
});

describe('SupabaseAdminClient.setRole', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('merges the role into the existing app_metadata instead of replacing it', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          id: 'u1',
          email: 'guest@example.com',
          app_metadata: { provider: 'email', providers: ['email'] },
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ id: 'u1' }));
    vi.stubGlobal('fetch', fetchMock);

    await client().setRole('u1', 'admin');

    const [url, init] = fetchMock.mock.calls[1] ?? [];
    expect(url).toBe('https://project.test/auth/v1/admin/users/u1');
    expect((init as RequestInit | undefined)?.method).toBe('PUT');
    expect(JSON.parse(String((init as RequestInit | undefined)?.body))).toEqual({
      app_metadata: { provider: 'email', providers: ['email'], role: 'admin' },
    });
  });

  it('refuses to write a role for an unknown user', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ message: 'not found' }, 404)),
    );

    await expect(client().setRole('missing', 'admin')).rejects.toThrow(/unknown auth user/);
  });
});

describe('SupabaseAdminClient.createUser', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates an email-confirmed user without a password', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        id: 'u2',
        email: 'owner@example.com',
        email_confirmed_at: '2026-11-04T09:00:00.000Z',
        app_metadata: {},
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const user = await client().createUser({
      email: 'owner@example.com',
      fullName: 'Owner Name',
    });

    expect(user.id).toBe('u2');
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://project.test/auth/v1/admin/users');
    expect(JSON.parse(String((init as RequestInit | undefined)?.body))).toEqual({
      email: 'owner@example.com',
      email_confirm: true,
      user_metadata: { full_name: 'Owner Name' },
    });
  });

  it('fails loudly when Supabase rejects the create', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ message: 'boom' }, 500)),
    );

    await expect(
      client().createUser({ email: 'owner@example.com' }),
    ).rejects.toThrow(/createUser failed with status 500/);
  });

  it('reports an email that already has a Supabase user', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ message: 'exists' }, 422)),
    );

    await expect(client().createUser({ email: 'owner@example.com' })).rejects.toBeInstanceOf(
      SupabaseEmailInUseError,
    );
  });
});

describe('SupabaseAdminClient.createSignedUploadUrl', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('requests a signed upload and returns an absolute URL', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        url: '/object/upload/sign/listing-images/listings/u1/pool.jpg?token=signed',
        token: 'signed',
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const upload = await client().createSignedUploadUrl(
      'listing-images',
      'listings/u1/pool.jpg',
    );

    expect(upload).toEqual({
      path: 'listings/u1/pool.jpg',
      signedUrl:
        'https://project.test/storage/v1/object/upload/sign/listing-images/listings/u1/pool.jpg?token=signed',
      token: 'signed',
    });

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(
      'https://project.test/storage/v1/object/upload/sign/listing-images/listings/u1/pool.jpg',
    );
    expect((init as RequestInit | undefined)?.method).toBe('POST');
    expect((init as RequestInit | undefined)?.headers).toMatchObject({
      apikey: SERVICE_KEY,
      authorization: `Bearer ${SERVICE_KEY}`,
    });
  });

  it('accepts an absolute URL from storage and rejects a malformed payload', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValueOnce(
        jsonResponse({ url: 'https://storage.test/signed?token=x', token: 'x' }),
      ),
    );
    await expect(
      client().createSignedUploadUrl('listing-images', 'listings/u1/pool.jpg'),
    ).resolves.toMatchObject({ signedUrl: 'https://storage.test/signed?token=x' });

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse({ url: '/signed' })),
    );
    await expect(
      client().createSignedUploadUrl('listing-images', 'listings/u1/pool.jpg'),
    ).rejects.toThrow(/invalid payload/);
  });

  it('fails without exposing the service role key', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ message: 'boom' }, 500)),
    );

    const error: unknown = await client()
      .createSignedUploadUrl('listing-images', 'listings/u1/pool.jpg')
      .catch((thrown: unknown) => thrown);

    expect((error as Error).message).toBe('Supabase signed upload failed with status 500');
    expect((error as Error).message).not.toContain(SERVICE_KEY);
  });
});

describe('SupabaseAdminClient.publicUrl', () => {
  it('builds an encoded public URL without a network call', () => {
    const url = client().publicUrl('listing-images', 'listings/u1/my photo.jpg');

    expect(url).toBe(
      'https://project.test/storage/v1/object/public/listing-images/listings/u1/my%20photo.jpg',
    );
  });
});
