import { randomUUID } from 'node:crypto';
import { describe, it } from 'vitest';
import { prisma } from '../../src/lib/prisma.js';
import type { FakeOpenAI } from '../providers/openai/openai.fake.js';
import {
  addPartnerStaff,
  admin,
  diningListing,
  diningSlot,
  experienceListing,
  experienceSession,
  guest,
  partner,
  partnerStaff,
  roomType,
  stayListing,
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
    const { guest: guestRow, actor: guestActor } = await guest({ verified: true });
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

    // Listing targets. Each mutation gets its own row so the matrix can run the
    // partner before the admin without one action invalidating the next.
    const publicListing = await stayListing({
      partner: sharedPartner.partner,
      status: 'APPROVED',
      slug: 'role-matrix-public-stay',
      images: [{ url: 'https://cdn.test/role-matrix.jpg' }],
    });
    const listTarget = await stayListing({
      partner: sharedPartner.partner,
      status: 'DRAFT',
    });
    const translationTarget = await stayListing({
      partner: sharedPartner.partner,
      status: 'DRAFT',
    });
    const submitTarget = await stayListing({
      partner: sharedPartner.partner,
      status: 'DRAFT',
    });
    const pointsTarget = await stayListing({
      partner: sharedPartner.partner,
      status: 'DRAFT',
    });
    const imageTarget = await stayListing({
      partner: sharedPartner.partner,
      status: 'DRAFT',
    });
    const image = await prisma.listingImage.create({
      data: { listingId: imageTarget.id, url: 'https://cdn.test/one.jpg', sortOrder: 0 },
    });
    const imageToDelete = await prisma.listingImage.create({
      data: { listingId: imageTarget.id, url: 'https://cdn.test/two.jpg', sortOrder: 1 },
    });
    const deleteTargetListing = await stayListing({
      partner: sharedPartner.partner,
      status: 'DRAFT',
    });
    const adminDetailTarget = await stayListing({
      partner: sharedPartner.partner,
      status: 'PENDING_REVIEW',
    });
    const adminTranslationTarget = await stayListing({
      partner: sharedPartner.partner,
      status: 'PENDING_REVIEW',
    });
    const approveListing = await diningListing({
      partner: sharedPartner.partner,
      status: 'PENDING_REVIEW',
    });
    const rejectListing = await diningListing({
      partner: sharedPartner.partner,
      status: 'PENDING_REVIEW',
    });
    const suspendListing = await diningListing({
      partner: sharedPartner.partner,
      status: 'APPROVED',
    });

    // Inventory targets for Phase 4 routes.
    const matrixRoomType = await roomType({ listing: publicListing });
    const matrixRoomTypeToDelete = await roomType({ listing: publicListing });
    const matrixDiningListing = await diningListing({
      partner: sharedPartner.partner,
      status: 'APPROVED',
    });
    const matrixDiningSlot = await diningSlot({
      listing: matrixDiningListing,
      startsAt: '2026-12-20T18:00:00.000Z',
    });
    const matrixDiningSlotToDelete = await diningSlot({
      listing: matrixDiningListing,
      startsAt: '2026-12-20T20:00:00.000Z',
    });
    const matrixExperienceListing = await experienceListing({
      partner: sharedPartner.partner,
      status: 'APPROVED',
    });
    const matrixExperienceSession = await experienceSession({
      listing: matrixExperienceListing,
      startsAt: '2026-12-20T09:00:00.000Z',
    });
    const matrixExperienceSessionToDelete = await experienceSession({
      listing: matrixExperienceListing,
      startsAt: '2026-12-20T14:00:00.000Z',
    });

    const fakeOpenAi = ctx.providers.openai as FakeOpenAI;
    fakeOpenAi.reset();
    fakeOpenAi.queueSearchResult({
      vertical: 'STAY',
      state: 'Lagos',
      city: 'Ikeja',
    });

    const cases: readonly RoleMatrixCase[] = [
      {
        name: 'GET /v1/listings',
        method: 'get',
        path: '/v1/listings?state=Lagos',
        expected: { none: 200, guest: 200, partner: 200, admin: 200 },
      },
      {
        name: 'POST /v1/search/ai',
        method: 'post',
        path: '/v1/search/ai',
        body: { query: 'Hotels in Ikeja Lagos' },
        expected: { none: 200, guest: 200, partner: 200, admin: 200 },
      },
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
        name: 'GET /v1/points',
        method: 'get',
        path: '/v1/points',
        expected: { none: 401, guest: 200, partner: 403, admin: 403 },
      },
      {
        name: 'GET /v1/points/ledger',
        method: 'get',
        path: '/v1/points/ledger',
        expected: { none: 401, guest: 200, partner: 403, admin: 403 },
      },
      {
        name: 'POST /v1/admin/guests/:id/points-adjustment',
        method: 'post',
        path: `/v1/admin/guests/${guestRow.id}/points-adjustment`,
        body: { delta: 100, note: 'Role matrix points adjustment' },
        expected: { none: 401, guest: 403, partner: 403, admin: 200 },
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
        name: 'GET /v1/partner/listings',
        method: 'get',
        path: '/v1/partner/listings',
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'POST /v1/partner/listings',
        method: 'post',
        path: '/v1/partner/listings',
        body: {
          vertical: 'STAY',
          name: 'Role Matrix Listing',
          description: 'A listing created by the role matrix test.',
          state: location.state,
          city: location.city,
          addressLine: '1 Matrix Road',
          stayDetails: {
            propertyType: 'Hotel',
            checkInTime: '14:00',
            checkOutTime: '11:00',
          },
        },
        expected: { none: 401, guest: 403, partner: 201, admin: 403 },
      },
      {
        name: 'GET /v1/partner/listings/:id',
        method: 'get',
        path: `/v1/partner/listings/${listTarget.id}`,
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'PATCH /v1/partner/listings/:id',
        method: 'patch',
        path: `/v1/partner/listings/${listTarget.id}`,
        body: { amenities: ['WiFi'] },
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'DELETE /v1/partner/listings/:id',
        method: 'delete',
        path: `/v1/partner/listings/${deleteTargetListing.id}`,
        expected: { none: 401, guest: 403, partner: 204, admin: 403 },
      },
      {
        name: 'PUT /v1/partner/listings/:id/translations/:locale',
        method: 'put',
        path: `/v1/partner/listings/${translationTarget.id}/translations/en`,
        body: {
          name: 'Role Matrix Rename',
          description: 'A role matrix listing with updated English text.',
        },
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'POST /v1/partner/listings/:id/submit',
        method: 'post',
        path: `/v1/partner/listings/${submitTarget.id}/submit`,
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'PATCH /v1/partner/listings/:id/points-settings',
        method: 'patch',
        path: `/v1/partner/listings/${pointsTarget.id}/points-settings`,
        body: { acceptsPoints: true },
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'POST /v1/partner/listings/:id/images/upload-url',
        method: 'post',
        path: `/v1/partner/listings/${imageTarget.id}/images/upload-url`,
        body: { fileName: 'matrix.jpg', contentType: 'image/jpeg' },
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'POST /v1/partner/listings/:id/images',
        method: 'post',
        path: `/v1/partner/listings/${imageTarget.id}/images`,
        body: {
          path: `listings/${imageTarget.id}/${randomUUID()}.jpg`,
          altText: 'Matrix image',
        },
        expected: { none: 401, guest: 403, partner: 201, admin: 403 },
      },
      {
        name: 'PATCH /v1/partner/listings/:id/images/:imageId',
        method: 'patch',
        path: `/v1/partner/listings/${imageTarget.id}/images/${image.id}`,
        body: { altText: 'Updated by matrix' },
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'DELETE /v1/partner/listings/:id/images/:imageId',
        method: 'delete',
        path: `/v1/partner/listings/${imageTarget.id}/images/${imageToDelete.id}`,
        expected: { none: 401, guest: 403, partner: 204, admin: 403 },
      },
      {
        name: 'GET /v1/listings/:slug',
        method: 'get',
        path: `/v1/listings/${publicListing.slug}`,
        expected: { none: 200, guest: 200, partner: 200, admin: 200 },
      },
      {
        name: 'GET /v1/listings/:id/availability',
        method: 'get',
        path: `/v1/listings/${publicListing.id}/availability?roomTypeId=${matrixRoomType.id}&from=2026-12-20&to=2026-12-22`,
        expected: { none: 200, guest: 200, partner: 200, admin: 200 },
      },
      {
        name: 'GET /v1/partner/listings/:id/room-types',
        method: 'get',
        path: `/v1/partner/listings/${publicListing.id}/room-types`,
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'POST /v1/partner/listings/:id/room-types',
        method: 'post',
        path: `/v1/partner/listings/${publicListing.id}/room-types`,
        body: {
          name: 'Matrix Room Type',
          maxGuests: 2,
          totalUnits: 4,
          basePriceKobo: 4_500_000,
        },
        expected: { none: 401, guest: 403, partner: 201, admin: 403 },
      },
      {
        name: 'PATCH /v1/partner/listings/:id/room-types/:rtId',
        method: 'patch',
        path: `/v1/partner/listings/${publicListing.id}/room-types/${matrixRoomType.id}`,
        body: { maxGuests: 3 },
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'DELETE /v1/partner/listings/:id/room-types/:rtId',
        method: 'delete',
        path: `/v1/partner/listings/${publicListing.id}/room-types/${matrixRoomTypeToDelete.id}`,
        expected: { none: 401, guest: 403, partner: 204, admin: 403 },
      },
      {
        name: 'PUT /v1/partner/room-types/:rtId/inventory',
        method: 'put',
        path: `/v1/partner/room-types/${matrixRoomType.id}/inventory`,
        body: {
          from: '2026-12-20',
          to: '2026-12-22',
          priceKobo: 5_000_000,
        },
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'GET /v1/partner/listings/:id/calendar',
        method: 'get',
        path: `/v1/partner/listings/${publicListing.id}/calendar?from=2026-12-20&to=2026-12-22`,
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'GET /v1/partner/listings/:id/dining-slots',
        method: 'get',
        path: `/v1/partner/listings/${matrixDiningListing.id}/dining-slots`,
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'POST /v1/partner/listings/:id/dining-slots',
        method: 'post',
        path: `/v1/partner/listings/${matrixDiningListing.id}/dining-slots`,
        body: {
          startsAt: '2026-12-21T18:00:00.000Z',
          capacity: 16,
        },
        expected: { none: 401, guest: 403, partner: 201, admin: 403 },
      },
      {
        name: 'PATCH /v1/partner/listings/:id/dining-slots/:slotId',
        method: 'patch',
        path: `/v1/partner/listings/${matrixDiningListing.id}/dining-slots/${matrixDiningSlot.id}`,
        body: { capacity: 24 },
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'DELETE /v1/partner/listings/:id/dining-slots/:slotId',
        method: 'delete',
        path: `/v1/partner/listings/${matrixDiningListing.id}/dining-slots/${matrixDiningSlotToDelete.id}`,
        expected: { none: 401, guest: 403, partner: 204, admin: 403 },
      },
      {
        name: 'GET /v1/partner/listings/:id/sessions',
        method: 'get',
        path: `/v1/partner/listings/${matrixExperienceListing.id}/sessions`,
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'POST /v1/partner/listings/:id/sessions',
        method: 'post',
        path: `/v1/partner/listings/${matrixExperienceListing.id}/sessions`,
        body: {
          startsAt: '2026-12-21T09:00:00.000Z',
          capacity: 10,
          priceKobo: 2_500_000,
        },
        expected: { none: 401, guest: 403, partner: 201, admin: 403 },
      },
      {
        name: 'PATCH /v1/partner/listings/:id/sessions/:sessionId',
        method: 'patch',
        path: `/v1/partner/listings/${matrixExperienceListing.id}/sessions/${matrixExperienceSession.id}`,
        body: { capacity: 16 },
        expected: { none: 401, guest: 403, partner: 200, admin: 403 },
      },
      {
        name: 'DELETE /v1/partner/listings/:id/sessions/:sessionId',
        method: 'delete',
        path: `/v1/partner/listings/${matrixExperienceListing.id}/sessions/${matrixExperienceSessionToDelete.id}`,
        expected: { none: 401, guest: 403, partner: 204, admin: 403 },
      },
      {
        name: 'GET /v1/admin/listings',
        method: 'get',
        path: '/v1/admin/listings',
        expected: { none: 401, guest: 403, partner: 403, admin: 200 },
      },
      {
        name: 'GET /v1/admin/listings/:id',
        method: 'get',
        path: `/v1/admin/listings/${adminDetailTarget.id}`,
        expected: { none: 401, guest: 403, partner: 403, admin: 200 },
      },
      {
        name: 'PUT /v1/admin/listings/:id/translations/:locale',
        method: 'put',
        path: `/v1/admin/listings/${adminTranslationTarget.id}/translations/pcm`,
        body: {
          name: 'Admin Pidgin',
          description: 'Admin written Pidgin description for the matrix.',
        },
        expected: { none: 401, guest: 403, partner: 403, admin: 200 },
      },
      {
        name: 'POST /v1/admin/listings/:id/approve',
        method: 'post',
        path: `/v1/admin/listings/${approveListing.id}/approve`,
        expected: { none: 401, guest: 403, partner: 403, admin: 200 },
      },
      {
        name: 'POST /v1/admin/listings/:id/reject',
        method: 'post',
        path: `/v1/admin/listings/${rejectListing.id}/reject`,
        body: { reason: 'Role matrix rejection' },
        expected: { none: 401, guest: 403, partner: 403, admin: 200 },
      },
      {
        name: 'POST /v1/admin/listings/:id/suspend',
        method: 'post',
        path: `/v1/admin/listings/${suspendListing.id}/suspend`,
        body: { reason: 'Role matrix suspension' },
        expected: { none: 401, guest: 403, partner: 403, admin: 200 },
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
  }, 240_000);
});
