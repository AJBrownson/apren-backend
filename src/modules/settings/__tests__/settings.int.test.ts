import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { admin, setSettings } from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import type { TestActor } from '../../../../test/helpers/auth.js';
import { clock } from '../../../../src/lib/time.js';
import { DEFAULT_SETTINGS } from '../settings.registry.js';
import { settingResponseSchema } from '../settings.schemas.js';

const ctx = createTestContext();

function getSetting(actor: TestActor, key: string) {
  return request(ctx.app).get(`/v1/admin/settings/${key}`).set(actor.header);
}

function putSetting(actor: TestActor, key: string, body: unknown) {
  return request(ctx.app).put(`/v1/admin/settings/${key}`).set(actor.header).send(body as object);
}

describe('GET /v1/admin/settings/:key', () => {
  it('returns the documented default when no row exists', async () => {
    const { actor } = await admin();

    const response = await getSetting(actor, 'commissionBps');

    expect(response.status).toBe(200);
    expect(settingResponseSchema.parse(response.body)).toEqual({
      data: { key: 'commissionBps', value: 1500 },
    });
  });

  it('returns a value an admin previously stored', async () => {
    await setSettings({ holdMinutes: 30 });
    const { actor } = await admin();

    const response = await getSetting(actor, 'holdMinutes');

    expect(settingResponseSchema.parse(response.body)).toEqual({
      data: { key: 'holdMinutes', value: 30 },
    });
  });

  it('is open to every admin role', async () => {
    const { actor } = await admin({ role: 'SUPPORT' });

    const response = await getSetting(actor, 'pointValueKobo');

    expect(response.status).toBe(200);
  });

  it('returns NOT_FOUND for an unknown key', async () => {
    const { actor } = await admin();

    const response = await getSetting(actor, 'retiredKey');

    expect(response.status).toBe(404);
    expect(response.body.error).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('falls back to the default when a stored row is invalid', async () => {
    await setSettings({ commissionBps: 'not-a-number' });
    const { actor } = await admin();

    const response = await getSetting(actor, 'commissionBps');

    expect(settingResponseSchema.parse(response.body).data.value).toBe(1500);
  });

  it('ignores unknown keys stored in the table', async () => {
    await ctx.prisma.appSetting.create({ data: { key: 'retiredKey', value: 5 } });
    const { actor } = await admin();

    const response = await getSetting(actor, 'commissionBps');

    expect(response.status).toBe(200);
  });
});

describe('PUT /v1/admin/settings/:key', () => {
  it('validates, stores and audits a change', async () => {
    const { admin: row, actor } = await admin();

    const response = await putSetting(actor, 'commissionBps', { value: 2000 });

    expect(response.status).toBe(200);
    expect(settingResponseSchema.parse(response.body)).toEqual({
      data: { key: 'commissionBps', value: 2000 },
    });

    const stored = await ctx.prisma.appSetting.findUniqueOrThrow({
      where: { key: 'commissionBps' },
    });
    expect(stored.value).toBe(2000);
    expect(stored.updatedByAdminId).toBe(row.id);

    const audit = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { action: 'settings.updated' },
    });
    expect(audit.actorType).toBe('ADMIN');
    expect(audit.actorId).toBe(row.id);
    expect(audit.entityType).toBe('AppSetting');
    expect(audit.entityId).toBe('commissionBps');
    expect(audit.requestId).toBe(response.headers['x-request-id']);
    expect(audit.diff).toEqual({ key: 'commissionBps', before: 1500, after: 2000 });
  });

  it('rejects an invalid value without writing or auditing', async () => {
    const { actor } = await admin();

    const response = await putSetting(actor, 'commissionBps', { value: 20_000 });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(await ctx.prisma.appSetting.count()).toBe(0);
    expect(await ctx.prisma.auditLog.count()).toBe(0);
  });

  it('rejects an unknown field in the body', async () => {
    const { actor } = await admin();

    const response = await putSetting(actor, 'holdMinutes', { value: 20, note: 'sneaky' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('validates the cancellation policy shape', async () => {
    const { actor } = await admin();
    const policy = {
      ...DEFAULT_SETTINGS.cancellationPolicy,
      dining: { cancelHoursBeforeSlot: 3 },
    };

    const accepted = await putSetting(actor, 'cancellationPolicy', { value: policy });
    expect(accepted.status).toBe(200);

    const reversedTiers = {
      ...policy,
      stayOrExperienceTiers: [...policy.stayOrExperienceTiers].reverse(),
    };
    const rejected = await putSetting(actor, 'cancellationPolicy', { value: reversedTiers });
    expect(rejected.status).toBe(400);
  });

  it('is restricted to SUPER admins', async () => {
    const { actor } = await admin({ role: 'REVIEWER' });

    const response = await putSetting(actor, 'commissionBps', { value: 2000 });

    expect(response.status).toBe(403);
    expect(response.body.error).toMatchObject({ code: 'FORBIDDEN' });
    expect(await ctx.prisma.appSetting.count()).toBe(0);
  });

  it('returns NOT_FOUND for an unknown key instead of creating it', async () => {
    const { actor } = await admin();

    const response = await putSetting(actor, 'retiredKey', { value: 1 });

    expect(response.status).toBe(404);
    expect(await ctx.prisma.appSetting.count()).toBe(0);
  });
});

describe('settings cache', () => {
  it('serves the cached value for 60 seconds and refetches after', async () => {
    const { actor } = await admin();
    clock.setTime('2026-11-04T09:00:00.000Z');

    await getSetting(actor, 'commissionBps');
    await setSettings({ commissionBps: 2500 }, { resetCache: false });

    const cached = await getSetting(actor, 'commissionBps');
    expect(settingResponseSchema.parse(cached.body).data.value).toBe(1500);

    clock.advance(59_999);
    const stillCached = await getSetting(actor, 'commissionBps');
    expect(settingResponseSchema.parse(stillCached.body).data.value).toBe(1500);

    clock.advance(2);
    const refreshed = await getSetting(actor, 'commissionBps');
    expect(settingResponseSchema.parse(refreshed.body).data.value).toBe(2500);
  });

  it('invalidates immediately after a write', async () => {
    const { actor } = await admin();

    await getSetting(actor, 'commissionBps');
    await putSetting(actor, 'commissionBps', { value: 1800 });

    const response = await getSetting(actor, 'commissionBps');
    expect(settingResponseSchema.parse(response.body).data.value).toBe(1800);
  });

  it('validates on read, so a hand-edited row cannot reach callers', async () => {
    const { actor } = await admin();
    await setSettings({ diningPointsRefundOnAttend: 'yes' });

    const response = await getSetting(actor, 'diningPointsRefundOnAttend');

    expect(settingResponseSchema.parse(response.body).data.value).toBe(true);
  });
});

describe('settings response contract', () => {
  it('matches the shared schema for every key', async () => {
    const { actor } = await admin();

    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      const response = await getSetting(actor, key);
      expect(settingResponseSchema.safeParse(response.body).success).toBe(true);
    }
  });
});
