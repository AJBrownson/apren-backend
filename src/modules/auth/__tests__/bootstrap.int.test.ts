import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { setSettings } from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import { issueTestToken } from '../../../../test/helpers/auth.js';
import { expectBalanceConsistent } from '../../../../test/helpers/points.js';
import { meResponseSchema } from '../../guests/guest.schemas.js';

const ctx = createTestContext();

function addSupabaseUser(options: { verified?: boolean; email?: string | null } = {}): {
  authUserId: string;
  email: string;
} {
  const authUserId = randomUUID();
  const email = options.email === undefined ? `signup-${authUserId}@example.test` : options.email;

  ctx.supabaseAdmin.addUser({
    id: authUserId,
    email,
    emailConfirmedAt:
      options.verified === false ? null : new Date('2026-11-04T09:00:00.000Z').toISOString(),
  });

  return { authUserId, email: email ?? '' };
}

function bearerFor(authUserId: string, email?: string): { authorization: string } {
  return {
    authorization: `Bearer ${issueTestToken({ sub: authUserId, email: email ?? null })}`,
  };
}

function bootstrap(
  authUserId: string,
  body: Record<string, unknown> = { fullName: 'Ada Obi' },
  email?: string,
) {
  return request(ctx.app)
    .post('/v1/auth/bootstrap')
    .set(bearerFor(authUserId, email))
    .send(body);
}

describe('POST /v1/auth/bootstrap', () => {
  it('creates the guest from the Supabase user and sets the role claim', async () => {
    const user = addSupabaseUser();

    const response = await bootstrap(user.authUserId, {
      fullName: 'Ada Obi',
      phone: '+2348012345678',
    });

    expect(response.status).toBe(201);
    const profile = meResponseSchema.parse(response.body.data);
    expect(profile).toMatchObject({
      role: 'guest',
      email: user.email,
      fullName: 'Ada Obi',
      phone: '+2348012345678',
      preferredLocale: 'en',
      pointsBalance: 500,
    });

    expect(ctx.supabaseAdmin.roleOf(user.authUserId)).toBe('guest');
    const guest = await ctx.prisma.guest.findUniqueOrThrow({
      where: { authUserId: user.authUserId },
    });
    expect(guest.emailVerifiedAt?.toISOString()).toBe('2026-11-04T09:00:00.000Z');
    expect(guest.pointsBalance).toBe(500);
    await expectBalanceConsistent(guest.id);
  });

  it('is idempotent: a second call returns the same guest and grants the bonus once', async () => {
    const user = addSupabaseUser();

    const first = await bootstrap(user.authUserId);
    const second = await bootstrap(user.authUserId, { fullName: 'Ignored Name' });

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(meResponseSchema.parse(second.body.data)).toMatchObject({
      fullName: 'Ada Obi',
      pointsBalance: 500,
    });

    expect(await ctx.prisma.guest.count()).toBe(1);
    expect(await ctx.prisma.pointsLedger.count()).toBe(1);
  });

  it('does not grant the bonus before the email is verified', async () => {
    const user = addSupabaseUser({ verified: false });

    const response = await bootstrap(user.authUserId);

    expect(response.status).toBe(201);
    expect(meResponseSchema.parse(response.body.data)).toMatchObject({
      pointsBalance: 0,
      emailVerifiedAt: null,
    });
    expect(await ctx.prisma.pointsLedger.count()).toBe(0);

    ctx.supabaseAdmin.setEmailVerified(user.authUserId, true);
    const afterVerification = await bootstrap(user.authUserId);

    expect(afterVerification.status).toBe(200);
    const profile = meResponseSchema.parse(afterVerification.body.data);
    expect(profile).toMatchObject({ pointsBalance: 500 });
    if (profile.role !== 'guest') {
      throw new Error(`expected a guest profile, got ${profile.role}`);
    }
    expect(profile.emailVerifiedAt).not.toBeNull();
    expect(await ctx.prisma.pointsLedger.count()).toBe(1);
  });

  it('uses the signupBonusPoints setting', async () => {
    await setSettings({ signupBonusPoints: 250 });
    const user = addSupabaseUser();

    const response = await bootstrap(user.authUserId);

    expect(meResponseSchema.parse(response.body.data)).toMatchObject({ pointsBalance: 250 });
  });

  it('writes no ledger row when the bonus is disabled', async () => {
    await setSettings({ signupBonusPoints: 0 });
    const user = addSupabaseUser();

    const response = await bootstrap(user.authUserId);

    expect(response.status).toBe(201);
    expect(meResponseSchema.parse(response.body.data)).toMatchObject({ pointsBalance: 0 });
    expect(await ctx.prisma.pointsLedger.count()).toBe(0);
  });

  it('grants the bonus exactly once under parallel calls', async () => {
    const user = addSupabaseUser();

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => bootstrap(user.authUserId)),
    );

    const statuses = responses.map((response) => response.status).sort();
    expect(statuses.filter((status) => status === 201)).toHaveLength(1);
    expect(statuses.every((status) => status === 200 || status === 201)).toBe(true);

    const guests = await ctx.prisma.guest.findMany();
    expect(guests).toHaveLength(1);
    expect(guests[0]?.pointsBalance).toBe(500);
    expect(await ctx.prisma.pointsLedger.count()).toBe(1);
    await expectBalanceConsistent(guests[0]?.id ?? '');
  });

  it('refuses to create a guest for a token that already has another role', async () => {
    const user = addSupabaseUser();
    const token = issueTestToken({ sub: user.authUserId, email: user.email, role: 'admin' });

    const response = await request(ctx.app)
      .post('/v1/auth/bootstrap')
      .set({ authorization: `Bearer ${token}` })
      .send({ fullName: 'Ada Obi' });

    expect(response.status).toBe(403);
    expect(response.body.error).toMatchObject({ code: 'FORBIDDEN' });
    expect(await ctx.prisma.guest.count()).toBe(0);
    expect(ctx.supabaseAdmin.roleOf(user.authUserId)).toBeUndefined();
  });

  it('rejects an email that another guest already owns', async () => {
    const existingEmail = `taken-${randomUUID()}@example.test`;
    await ctx.prisma.guest.create({
      data: {
        authUserId: randomUUID(),
        email: existingEmail,
        fullName: 'Existing Guest',
      },
    });
    const user = addSupabaseUser({ email: existingEmail });

    const response = await bootstrap(user.authUserId);

    expect(response.status).toBe(409);
    expect(response.body.error).toMatchObject({ code: 'CONFLICT' });
    expect(await ctx.prisma.guest.count()).toBe(1);
  });

  it('validates the body strictly', async () => {
    const user = addSupabaseUser();

    const missingName = await bootstrap(user.authUserId, {});
    expect(missingName.status).toBe(400);
    expect(missingName.body.error.code).toBe('VALIDATION_ERROR');

    const unknownField = await bootstrap(user.authUserId, {
      fullName: 'Ada Obi',
      email: 'attacker@example.test',
    });
    expect(unknownField.status).toBe(400);
    expect(unknownField.body.error.code).toBe('VALIDATION_ERROR');

    const badPhone = await bootstrap(user.authUserId, { fullName: 'Ada Obi', phone: '08012345678' });
    expect(badPhone.status).toBe(400);
  });

  it('takes the email from Supabase, not from the token', async () => {
    const user = addSupabaseUser();

    const response = await bootstrap(user.authUserId, { fullName: 'Ada Obi' }, 'stale@example.test');

    expect(response.status).toBe(201);
    expect(meResponseSchema.parse(response.body.data)).toMatchObject({ email: user.email });
  });

  it('rejects a Supabase user without an email with VALIDATION_ERROR', async () => {
    const authUserId = randomUUID();
    ctx.supabaseAdmin.addUser({ id: authUserId, email: null });

    const response = await bootstrap(authUserId);

    expect(response.status).toBe(400);
    expect(response.body.error).toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});
