import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { admin, guest, partnerStaff } from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import { LOCATION_SEED, NIGERIAN_STATES } from '../locations.data.js';
import {
  adminLocationsResponseSchema,
  publicLocationsResponseSchema,
} from '../locations.schemas.js';

const ctx = createTestContext();

describe('location seed', () => {
  it('inserts every state and major city once and is idempotent', async () => {
    const first = await ctx.services.locations.seed();
    const second = await ctx.services.locations.seed();

    expect(first.inserted).toBe(LOCATION_SEED.length);
    expect(first.total).toBe(LOCATION_SEED.length);
    expect(second.inserted).toBe(0);
    expect(second.total).toBe(LOCATION_SEED.length);
    expect(NIGERIAN_STATES).toHaveLength(37);
    const states = await ctx.prisma.location.findMany({
      distinct: ['state'],
      select: { state: true },
    });
    expect(states).toHaveLength(37);
  });
});

describe('GET /v1/locations', () => {
  it('returns every state with its cities alphabetically, without authentication', async () => {
    await ctx.services.locations.seed();

    const response = await request(ctx.app).get('/v1/locations');

    expect(response.status).toBe(200);
    const groups = publicLocationsResponseSchema.parse(response.body).data;
    expect(groups).toHaveLength(NIGERIAN_STATES.length);
    expect(groups.map((group) => group.state)).toEqual([...NIGERIAN_STATES].sort());

    const lagos = groups.find((group) => group.state === 'Lagos');
    expect(lagos?.cities).toContain('Ikeja');
    expect(lagos?.cities).toContain('Lekki');
    expect(lagos?.cities).toEqual([...lagos!.cities].sort());
  });

  it('returns an empty list before the seed runs', async () => {
    const response = await request(ctx.app).get('/v1/locations');

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([]);
  });
});

describe('admin locations', () => {
  it('lists locations and filters by state', async () => {
    await ctx.services.locations.seed();
    const { actor } = await admin();

    const all = await request(ctx.app).get('/v1/admin/locations').set(actor.header);
    const lagos = await request(ctx.app)
      .get('/v1/admin/locations?state=Lagos')
      .set(actor.header);

    expect(all.status).toBe(200);
    expect(adminLocationsResponseSchema.parse(all.body).data).toHaveLength(
      LOCATION_SEED.length,
    );
    expect(lagos.status).toBe(200);
    const rows = adminLocationsResponseSchema.parse(lagos.body).data;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.state === 'Lagos')).toBe(true);
  });

  it('creates a location and audits it', async () => {
    const { actor } = await admin({ role: 'REVIEWER' });

    const response = await request(ctx.app)
      .post('/v1/admin/locations')
      .set(actor.header)
      .send({ state: 'Ogun', city: 'Imeko' });

    expect(response.status).toBe(201);
    const created = response.body.data as { id: string; state: string; city: string };
    expect(created).toMatchObject({ state: 'Ogun', city: 'Imeko' });

    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'location.created', entityId: created.id },
    });
    expect(audit?.actorType).toBe('ADMIN');
  });

  it('rejects a duplicate state and city', async () => {
    const { actor } = await admin();
    await request(ctx.app)
      .post('/v1/admin/locations')
      .set(actor.header)
      .send({ state: 'Ogun', city: 'Imeko' });

    const response = await request(ctx.app)
      .post('/v1/admin/locations')
      .set(actor.header)
      .send({ state: 'Ogun', city: 'Imeko' });

    expect(response.status).toBe(409);
    expect(response.body.error).toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'duplicate_location' },
    });
  });

  it('updates and deletes a location, auditing both', async () => {
    const { actor } = await admin();
    const created = await request(ctx.app)
      .post('/v1/admin/locations')
      .set(actor.header)
      .send({ state: 'Ogun', city: 'Imeko' });
    const id = (created.body.data as { id: string }).id;

    const updated = await request(ctx.app)
      .patch(`/v1/admin/locations/${id}`)
      .set(actor.header)
      .send({ city: 'Imeko Afon' });
    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({ id, state: 'Ogun', city: 'Imeko Afon' });

    const removed = await request(ctx.app)
      .delete(`/v1/admin/locations/${id}`)
      .set(actor.header);
    expect(removed.status).toBe(204);
    expect(await ctx.prisma.location.count()).toBe(0);

    expect(
      await ctx.prisma.auditLog.count({ where: { action: 'location.updated', entityId: id } }),
    ).toBe(1);
    expect(
      await ctx.prisma.auditLog.count({ where: { action: 'location.deleted', entityId: id } }),
    ).toBe(1);
  });

  it('rejects an update that collides with another location', async () => {
    const { actor } = await admin();
    const first = await request(ctx.app)
      .post('/v1/admin/locations')
      .set(actor.header)
      .send({ state: 'Ogun', city: 'Imeko' });
    await request(ctx.app)
      .post('/v1/admin/locations')
      .set(actor.header)
      .send({ state: 'Ogun', city: 'Abeokuta' });
    const id = (first.body.data as { id: string }).id;

    const response = await request(ctx.app)
      .patch(`/v1/admin/locations/${id}`)
      .set(actor.header)
      .send({ city: 'Abeokuta' });

    expect(response.status).toBe(409);
  });

  it('returns 404 for unknown ids and validates the body', async () => {
    const { actor } = await admin();
    const missing = '00000000-0000-4000-8000-000000000000';

    const patch = await request(ctx.app)
      .patch(`/v1/admin/locations/${missing}`)
      .set(actor.header)
      .send({ city: 'Nowhere' });
    const remove = await request(ctx.app)
      .delete(`/v1/admin/locations/${missing}`)
      .set(actor.header);
    const empty = await request(ctx.app)
      .post('/v1/admin/locations')
      .set(actor.header)
      .send({ state: 'Ogun' });
    const unknown = await request(ctx.app)
      .post('/v1/admin/locations')
      .set(actor.header)
      .send({ state: 'Ogun', city: 'Imeko', country: 'NG' });

    expect(patch.status).toBe(404);
    expect(remove.status).toBe(404);
    expect(empty.status).toBe(400);
    expect(unknown.status).toBe(400);
  });

  it('allows only admins to read and only SUPER or REVIEWER to write', async () => {
    const guestActor = await guest();
    const partner = await partnerStaff();
    const finance = await admin({ role: 'FINANCE' });

    const guestRead = await request(ctx.app)
      .get('/v1/admin/locations')
      .set(guestActor.actor.header);
    const partnerRead = await request(ctx.app)
      .get('/v1/admin/locations')
      .set(partner.actor.header);
    const financeWrite = await request(ctx.app)
      .post('/v1/admin/locations')
      .set(finance.actor.header)
      .send({ state: 'Ogun', city: 'Imeko' });

    expect(guestRead.status).toBe(403);
    expect(partnerRead.status).toBe(403);
    expect(financeWrite.status).toBe(403);
    expect(financeWrite.body.error).toMatchObject({
      code: 'FORBIDDEN',
      details: { reason: 'wrong_admin_role' },
    });
  });
});
