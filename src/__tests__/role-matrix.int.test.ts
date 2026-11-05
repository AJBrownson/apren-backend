import { describe, it } from 'vitest';
import { admin, guest, partnerStaff } from '../../test/factories/index.js';
import { createTestContext } from '../../test/helpers/app.js';
import { expectRoleMatrix, type RoleMatrixCase } from '../../test/helpers/role-matrix.js';

const ctx = createTestContext();

/**
 * Every route that exists must appear here with its 401 / 403 / 2xx expectations
 * (TESTING.md 6). Later phases add their rows to this table.
 */
describe('role matrix', () => {
  it('guards every Phase 1 route for every role', async () => {
    const { actor: guestActor } = await guest({ verified: true });
    const { actor: partnerActor } = await partnerStaff();
    const { actor: adminActor } = await admin();

    const cases: readonly RoleMatrixCase[] = [
      {
        name: 'POST /v1/auth/bootstrap',
        method: 'post',
        path: '/v1/auth/bootstrap',
        body: { fullName: 'Role Matrix Guest' },
        expected: { none: 401, guest: 200, partner: 403, admin: 403 },
      },
      {
        name: 'GET /v1/me',
        method: 'get',
        path: '/v1/me',
        expected: { none: 401, guest: 200, partner: 200, admin: 200 },
      },
      {
        name: 'PATCH /v1/me',
        method: 'patch',
        path: '/v1/me',
        body: { fullName: 'Role Matrix Guest' },
        expected: { none: 401, guest: 200, partner: 403, admin: 403 },
      },
      {
        name: 'GET /v1/admin/settings/:key',
        method: 'get',
        path: '/v1/admin/settings/commissionBps',
        expected: { none: 401, guest: 403, partner: 403, admin: 200 },
      },
      {
        name: 'PUT /v1/admin/settings/:key',
        method: 'put',
        path: '/v1/admin/settings/commissionBps',
        body: { value: 1500 },
        expected: { none: 401, guest: 403, partner: 403, admin: 200 },
      },
    ];

    await expectRoleMatrix(ctx.app, cases, {
      guest: guestActor,
      partner: partnerActor,
      admin: adminActor,
    });
  });
});
