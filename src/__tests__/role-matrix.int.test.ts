import { describe, it } from 'vitest';
import { prisma } from '../../src/lib/prisma.js';
import {
  addPartnerStaff,
  admin,
  guest,
  partner,
  partnerStaff,
} from '../../test/factories/index.js';
import { createTestContext } from '../../test/helpers/app.js';
import { expectRoleMatrix, type RoleMatrixCase } from '../../test/helpers/role-matrix.js';

const ctx = createTestContext();

/**
 * Every route that exists must appear here with its 401 / 403 / 2xx expectations
 * (TESTING.md 6). Later phases add their rows to this table.
 */
describe('role matrix', () => {
  it('guards every route for every role', async () => {
    const { actor: guestActor } = await guest({ verified: true });
    ctx.supabaseAdmin.addUser({ id: guestActor.authUserId, email: guestActor.email });
    const sharedPartner = await partnerStaff();
    const { actor: adminActor } = await admin();

    // Staff targets for the partner-only mutations below.
    const patchTarget = await addPartnerStaff(sharedPartner.partner, {
      staffRole: 'FRONT_DESK',
    });
    const deleteTarget = await addPartnerStaff(sharedPartner.partner, {
      staffRole: 'FRONT_DESK',
    });

    // Review targets, one per action so each action starts from a valid status.
    const detailTarget = await partner({ status: 'PENDING_REVIEW' });
    const approveTarget = await partner({
      status: 'PENDING_REVIEW',
      bankCode: '058',
      bankAccountLast4: '6789',
      bankAccountName: 'ADA OBI',
      paystackSubaccountCode: 'ACCT_test_matrix_approve',
    });
    const rejectTarget = await partner({ status: 'PENDING_REVIEW' });
    const suspendTarget = await partner({ status: 'VERIFIED' });

    const location = await prisma.location.create({
      data: { state: 'Role Matrix State', city: 'Capital' },
    });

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
      {
        name: 'POST /v1/partners/register',
        method: 'post',
        path: '/v1/partners/register',
        body: { businessName: 'Role Matrix Partner', fullName: 'Role Matrix Owner' },
        expected: { none: 401, guest: 201, partner: 200, admin: 403 },
      },
      {
        name: 'GET /v1/partner/profile',
        method: 'get',
        path: '/v1/partner/profile',
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'PATCH /v1/partner/profile',
        method: 'patch',
        path: '/v1/partner/profile',
        body: { businessName: 'Role Matrix Partner' },
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'POST /v1/partner/bank-details',
        method: 'post',
        path: '/v1/partner/bank-details',
        body: { bankCode: '058', accountNumber: '0123456789' },
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'GET /v1/partner/banks',
        method: 'get',
        path: '/v1/partner/banks',
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'GET /v1/partner/staff',
        method: 'get',
        path: '/v1/partner/staff',
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'POST /v1/partner/staff',
        method: 'post',
        path: '/v1/partner/staff',
        body: {
          email: 'role-matrix-staff@example.test',
          fullName: 'Role Matrix Staff',
          role: 'FRONT_DESK',
        },
        expected: { none: 401, guest: 403, partner: 201, admin: 403 },
      },
      {
        name: 'PATCH /v1/partner/staff/:id',
        method: 'patch',
        path: `/v1/partner/staff/${patchTarget.staff.id}`,
        body: { role: 'MANAGER' },
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'DELETE /v1/partner/staff/:id',
        method: 'delete',
        path: `/v1/partner/staff/${deleteTarget.staff.id}`,
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'GET /v1/locations',
        method: 'get',
        path: '/v1/locations',
        expected: { none: 200, guest: 200, partner: 200, admin: 200 },
      },
      {
        name: 'GET /v1/admin/locations',
        method: 'get',
        path: '/v1/admin/locations',
        expected: { none: 401, guest: 403, partner: 403, admin: 200 },
      },
      {
        name: 'POST /v1/admin/locations',
        method: 'post',
        path: '/v1/admin/locations',
        body: { state: 'Role Matrix State', city: 'Second City' },
        expected: { none: 401, guest: 403, partner: 403, admin: 201 },
      },
      {
        name: 'PATCH /v1/admin/locations/:id',
        method: 'patch',
        path: `/v1/admin/locations/${location.id}`,
        body: { city: 'Renamed Capital' },
        expected: { none: 401, guest: 403, partner: 403, admin: 200 },
      },
      {
        name: 'DELETE /v1/admin/locations/:id',
        method: 'delete',
        path: `/v1/admin/locations/${location.id}`,
        expected: { none: 401, guest: 403, partner: 403, admin: 204 },
      },
      {
        name: 'GET /v1/admin/partners',
        method: 'get',
        path: '/v1/admin/partners',
        expected: { none: 401, guest: 403, partner: 403, admin: 200 },
      },
      {
        name: 'GET /v1/admin/partners/:id',
        method: 'get',
        path: `/v1/admin/partners/${detailTarget.id}`,
        expected: { none: 401, guest: 403, partner: 403, admin: 200 },
      },
      {
        name: 'POST /v1/admin/partners/:id/approve',
        method: 'post',
        path: `/v1/admin/partners/${approveTarget.id}/approve`,
        expected: { none: 401, guest: 403, partner: 403, admin: 200 },
      },
      {
        name: 'POST /v1/admin/partners/:id/reject',
        method: 'post',
        path: `/v1/admin/partners/${rejectTarget.id}/reject`,
        body: { reason: 'Role matrix rejection' },
        expected: { none: 401, guest: 403, partner: 403, admin: 200 },
      },
      {
        name: 'POST /v1/admin/partners/:id/suspend',
        method: 'post',
        path: `/v1/admin/partners/${suspendTarget.id}/suspend`,
        body: { reason: 'Role matrix suspension' },
        expected: { none: 401, guest: 403, partner: 403, admin: 200 },
      },
    ];

    await expectRoleMatrix(ctx.app, cases, {
      guest: guestActor,
      partner: sharedPartner.actor,
      admin: adminActor,
    });
  }, 120_000);
});
