import { describe, expect, it } from 'vitest';
import { admin, guest, partnerStaff } from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';

const ctx = createTestContext();

describe('AdminService.createAdmin', () => {
  it('creates an email-confirmed Supabase user, the admin row and the audit entry', async () => {
    const result = await ctx.services.admins.createAdmin({
      email: 'Owner@Example.com',
      fullName: 'Owner Name',
      role: 'SUPER',
    });

    expect(result.created).toBe(true);
    expect(ctx.supabaseAdmin.roleOf(result.authUserId)).toBe('admin');

    const row = await ctx.prisma.admin.findUniqueOrThrow({
      where: { authUserId: result.authUserId },
    });
    expect(row).toMatchObject({
      email: 'owner@example.com',
      fullName: 'Owner Name',
      role: 'SUPER',
      isActive: true,
    });

    const audit = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { action: 'admin.created' },
    });
    expect(audit.actorType).toBe('SYSTEM');
    expect(audit.actorId).toBeNull();
    expect(audit.entityType).toBe('Admin');
    expect(audit.entityId).toBe(row.id);
  });

  it('is safe to re-run for an existing admin', async () => {
    const first = await ctx.services.admins.createAdmin({
      email: 'owner@example.test',
      fullName: 'Owner Name',
      role: 'SUPER',
    });
    const second = await ctx.services.admins.createAdmin({
      email: 'owner@example.test',
      fullName: 'Owner Name',
      role: 'REVIEWER',
    });

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.admin.id).toBe(first.admin.id);
    expect(await ctx.prisma.admin.count()).toBe(1);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'admin.created' } })).toBe(1);
  });

  it('promotes an existing Supabase user when authUserId is provided', async () => {
    const authUser = ctx.supabaseAdmin.addUser({
      id: '9f9f9f9f-9f9f-4f9f-8f9f-9f9f9f9f9f9f',
      email: 'existing@example.test',
      emailConfirmedAt: new Date().toISOString(),
    });

    const result = await ctx.services.admins.createAdmin({
      email: 'existing@example.test',
      fullName: 'Existing Admin',
      role: 'SUPPORT',
      authUserId: authUser.id,
    });

    expect(result.authUserId).toBe(authUser.id);
    expect(ctx.supabaseAdmin.roleOf(authUser.id)).toBe('admin');
  });

  it('rejects an unknown auth user id', async () => {
    await expect(
      ctx.services.admins.createAdmin({
        email: 'missing@example.test',
        fullName: 'Missing',
        role: 'SUPER',
        authUserId: '00000000-0000-4000-8000-000000000001',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('rejects an auth user whose email differs from the requested one', async () => {
    const authUser = ctx.supabaseAdmin.addUser({
      id: '8f8f8f8f-8f8f-4f8f-8f8f-8f8f8f8f8f8f',
      email: 'one@example.test',
    });

    await expect(
      ctx.services.admins.createAdmin({
        email: 'two@example.test',
        fullName: 'Two',
        role: 'SUPER',
        authUserId: authUser.id,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await ctx.prisma.admin.count()).toBe(0);
  });

  it('rejects a second admin row for the same auth user', async () => {
    const authUser = ctx.supabaseAdmin.addUser({
      id: '7f7f7f7f-7f7f-4f7f-8f7f-7f7f7f7f7f7f',
      email: 'first@example.test',
    });
    await ctx.prisma.admin.create({
      data: {
        authUserId: authUser.id,
        email: 'first@example.test',
        fullName: 'First Admin',
        role: 'SUPER',
      },
    });

    await expect(
      ctx.services.admins.createAdmin({
        email: 'second@example.test',
        fullName: 'Second Admin',
        role: 'SUPER',
        authUserId: authUser.id,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await ctx.prisma.admin.count()).toBe(1);
  });
});

describe('AuditService', () => {
  it('maps each actor type and keeps the request context', async () => {
    const { guest: guestRow } = await guest();
    const { staff } = await partnerStaff();
    const { admin: adminRow } = await admin();

    const guestActor = await ctx.services.actors.resolve({
      subject: guestRow.authUserId,
      email: guestRow.email,
      claimRole: 'guest',
      expiresAt: 0,
    });
    const partnerActor = await ctx.services.actors.resolve({
      subject: staff.authUserId,
      email: staff.email,
      claimRole: 'partner',
      expiresAt: 0,
    });
    const adminActor = await ctx.services.actors.resolve({
      subject: adminRow.authUserId,
      email: adminRow.email,
      claimRole: 'admin',
      expiresAt: 0,
    });

    await ctx.services.audit.record({
      actor: guestActor,
      action: 'test.guest_action',
      entityType: 'Test',
      context: { requestId: 'req-guest', ip: '127.0.0.1' },
    });
    await ctx.services.audit.record({
      actor: partnerActor,
      action: 'test.partner_action',
      entityType: 'Test',
    });
    await ctx.services.audit.record({
      actor: adminActor,
      action: 'test.admin_action',
      entityType: 'Test',
      diff: { note: 'audited' },
    });
    await ctx.services.audit.record({
      actor: 'SYSTEM',
      action: 'test.system_action',
      entityType: 'Test',
    });

    const rows = await ctx.prisma.auditLog.findMany({ orderBy: { createdAt: 'asc' } });
    expect(rows.map((row) => row.actorType)).toEqual([
      'GUEST',
      'PARTNER_STAFF',
      'ADMIN',
      'SYSTEM',
    ]);
    expect(rows.map((row) => row.actorId)).toEqual([
      guestRow.id,
      staff.id,
      adminRow.id,
      null,
    ]);
    expect(rows[0]?.requestId).toBe('req-guest');
    expect(rows[0]?.ip).toBe('127.0.0.1');
    expect(rows[2]?.diff).toEqual({ note: 'audited' });
  });
});
