# 7even API Reference (v1)

Base path: `/v1`. JSON in and out. This is the contract the frontend and the partner app build against. Change it deliberately and update this file in the same commit.

## Conventions

- Auth: `Authorization: Bearer <Supabase access token>`. Roles: `public`, `guest`, `partner` (any partner staff), `admin`.
- Language: `Accept-Language: en | pcm` or `?lang=`. Falls back to `en`.
- Money: integers in kobo, field names end in `Kobo`. Currency is NGN.
- Dates: stay dates are `YYYY-MM-DD` (Africa/Lagos). Instants are ISO 8601 UTC.
- IDs: uuid. Bookings also have a short `reference`.
- Pagination: `?limit=20&cursor=<opaque>`. Response `{ data: [...], nextCursor: string | null }`.
- Idempotency: `Idempotency-Key` header is required on `POST /bookings` and `POST /bookings/:id/pay`.
- Success: `{ data: ... }`. Error:

```json
{ "error": { "code": "ROOM_UNAVAILABLE", "message": "English fallback text", "details": {}, "requestId": "..." } }
```

- The frontend maps `code` to English or Pidgin text. Never depend on `message`.

### Error codes (starting set)

`VALIDATION_ERROR`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`, `EMAIL_NOT_VERIFIED`, `ROOM_UNAVAILABLE`, `SLOT_UNAVAILABLE`, `SESSION_UNAVAILABLE`, `LISTING_NOT_BOOKABLE`, `INSUFFICIENT_POINTS`, `POINTS_NOT_ACCEPTED`, `POINTS_CAP_EXCEEDED`, `INVALID_STATE_TRANSITION`, `HOLD_EXPIRED`, `PAYMENT_AMOUNT_MISMATCH`, `PAYMENT_FAILED`, `CANCELLATION_NOT_ALLOWED`, `PARTNER_NOT_VERIFIED`, `SUBACCOUNT_MISSING`, `AI_SEARCH_UNAVAILABLE`, `IDEMPOTENCY_KEY_REQUIRED`, `INTERNAL_ERROR`, `SERVICE_UNAVAILABLE`.

`INTERNAL_ERROR` (500) is the only code for an unexpected failure: it never carries details or stacks. `SERVICE_UNAVAILABLE` (503) is returned by `/ready` when a dependency it checks is down.

## Public

| Method and path | Purpose |
|---|---|
| GET `/health`, `/ready` | Liveness and readiness (no `/v1` prefix) |
| GET `/v1/locations` | States and cities |
| GET `/v1/listings` | Search. Query: `vertical`, `state`, `city`, `q`, `checkIn`, `checkOut`, `date`, `guests`, `rooms`, `minPriceKobo`, `maxPriceKobo`, `amenities`, `sort` (`relevance`, `price_asc`, `price_desc`, `rating`), `limit`, `cursor` |
| GET `/v1/listings/:slug` | Listing detail with translations resolved, images, vertical details, room types |
| GET `/v1/listings/:id/availability` | Stays: `roomTypeId`, `from`, `to`, returns per-date units and prices. Dining: `date`, returns slots. Experience: `from`, `to`, returns sessions |
| POST `/v1/search/ai` | Body `{ query, lang? }`. Returns `{ interpretedFilters, results, nextCursor }`. Rate limited |
| GET `/v1/listings/:id/reviews` | Public reviews |

### Locations details

`GET /v1/locations` needs no token and returns the states with their cities, both alphabetical:

```json
{ "data": [ { "state": "Lagos", "cities": ["Badagry", "Epe", "Ikeja", "Ikorodu", "Lagos Island", "Lekki"] } ] }
```

The list comes from the `Location` table. Seed it with `npm run db:seed:locations` (idempotent: it only inserts missing state/city pairs).

## Auth and profile

| Method and path | Role | Purpose |
|---|---|---|
| POST `/v1/auth/bootstrap` | signed in | Create the guest profile after sign up, set role claim, grant signup bonus if email is verified (idempotent) |
| GET `/v1/me` | any | Current actor with role and profile |
| PATCH `/v1/me` | guest | Name, phone, `preferredLocale` |

### Auth details

`POST /v1/auth/bootstrap` body (`.strict()`, unknown fields rejected):

```json
{ "fullName": "Ada Obi", "phone": "+2348012345678", "preferredLocale": "en" }
```

`201` when the guest was created, `200` when it already existed. The response is the same object as `GET /v1/me`. Email and verification state come from Supabase, never from the body. Call it after sign up and again after confirming the email: the signup bonus is granted on the first call that sees a verified email, once per guest.

`GET /v1/me` returns the API role plus the profile for that role:

```json
{ "data": { "role": "guest", "id": "…", "email": "ada@example.com", "fullName": "Ada Obi", "phone": null, "preferredLocale": "en", "pointsBalance": 500, "emailVerifiedAt": "2026-11-04T09:00:00.000Z" } }
{ "data": { "role": "partner", "staffId": "…", "email": "owner@hotel.example", "fullName": "Owner Name", "staffRole": "OWNER", "partner": { "id": "…", "businessName": "Hotel Example", "status": "VERIFIED" } } }
{ "data": { "role": "admin", "id": "…", "email": "owner@7even.example", "fullName": "Owner Name", "adminRole": "SUPER" } }
```

`PATCH /v1/me` body: `fullName?`, `phone?` (E.164; `null` clears it), `preferredLocale?` (`en` or `pcm`). At least one field is required.

Role and status rules:

- `partner` in this document means any partner-side login. The JWT claim is `partner` (owner) or `partner_staff`; both satisfy a `partner` guard, and `staffRole` distinguishes them.
- The role is read only from `app_metadata.role`. A role placed in `user_metadata` is ignored.
- `401 UNAUTHENTICATED`: the token is missing, malformed, expired or not issued by this project. `403 FORBIDDEN`: the token is valid, but the caller has no actor row, is inactive or deleted, or lacks the role. `details.reason` is one of `missing_token`, `invalid_token`, `role_missing`, `actor_not_found`, `inactive`, `deleted`, `partner_suspended`, `wrong_role`, `wrong_admin_role`, `wrong_staff_role`, `role_mismatch`.

## Guest: bookings

| Method and path | Purpose |
|---|---|
| POST `/v1/bookings/quote` | Body: listing, dates or slot or session, quantities, `pointsToApply?`. Returns `subtotalKobo`, `pointsApplied`, `pointsValueKobo`, `cashAmountKobo`, `depositPoints`, cancellation summary. No side effects |
| POST `/v1/bookings` | Create booking and reserve inventory. Needs `Idempotency-Key`, verified email. Returns booking with `status`, `holdExpiresAt`, `cashAmountKobo`. If cash is 0 it is already CONFIRMED or AWAITING_PARTNER |
| POST `/v1/bookings/:id/pay` | Initialize Paystack. Returns `{ authorizationUrl, reference }`. Needs `Idempotency-Key` |
| GET `/v1/bookings` | My bookings, filter by `status`, `upcoming`, paginated |
| GET `/v1/bookings/:id` | Detail with status timeline, payment status, refund info |
| GET `/v1/bookings/:id/cancellation-preview` | Refund amount and points returned if cancelled now |
| POST `/v1/bookings/:id/cancel` | Cancel under the platform policy |
| POST `/v1/bookings/:id/review` | Body `{ rating, body? }`, completed bookings only, once |

## Guest: points and notifications

| Method and path | Purpose |
|---|---|
| GET `/v1/points` | Balance, point value, rules (earn rate, bonus) |
| GET `/v1/points/ledger` | History, paginated |
| GET `/v1/notifications` | List, `unreadOnly` filter |
| POST `/v1/notifications/:id/read`, POST `/v1/notifications/read-all` | Mark read |
| POST `/v1/push/subscribe`, DELETE `/v1/push/subscribe` | Register or remove a push subscription (any signed-in role) |

## Webhooks

| Method and path | Purpose |
|---|---|
| POST `/v1/webhooks/paystack` | Raw body. Verifies `x-paystack-signature`. Stores event, enqueues processing, returns 200 fast |

## Partner (role `partner`, scoped to own business)

Role inside the business: OWNER and MANAGER can do everything below. FRONT_DESK can read its own profile and the bank list; calendar and bookings routes will be opened to it as they land.

### Onboarding and staff

| Method and path | Role inside business | Purpose |
|---|---|---|
| POST `/v1/partners/register` | any signed-in non-admin | Create the business and the owner login (PENDING_REVIEW) |
| GET `/v1/partner/profile` | any | Business details for the caller |
| PATCH `/v1/partner/profile` | OWNER, MANAGER | Business details; a change while REJECTED resubmits |
| POST `/v1/partner/bank-details` | OWNER, MANAGER | Resolve the account and create the settlement subaccount. Stores only bank code, last 4 digits and account name |
| GET `/v1/partner/banks` | any | Banks Paystack can settle to, for the account picker |
| GET `/v1/partner/staff`, POST `/v1/partner/staff`, PATCH `/v1/partner/staff/:id`, DELETE `/v1/partner/staff/:id` | OWNER | Staff management; DELETE soft deletes |

### Partner details

`POST /v1/partners/register` body (`.strict()`):

```json
{ "businessName": "Ada Stays", "fullName": "Ada Obi", "contactEmail": "bookings@adastays.example", "contactPhone": "+2348012345678" }
```

Email comes from the Supabase user, never from the body; `contactEmail` is the public business email and defaults to the login email. `201` creates the business and an OWNER `PartnerStaff` row, and writes the `partner` claim. Calling it again with the same token returns the same profile with `200`, so the client can retry safely. An existing guest may register: the `Guest` row is kept but the `guest` endpoints stop working because a login has one role. An admin token is rejected with `details.reason = "role_mismatch"`.

The access token was issued before the claim was written, so the client must refresh the Supabase session (or sign in again) before calling `/v1/partner/*`. Invited staff have the same requirement after their first sign-in.

`GET /v1/partner/profile` returns the caller's business and staff row:

```json
{ "data": { "role": "partner", "partner": { "id": "…", "businessName": "Ada Stays", "contactEmail": "bookings@adastays.example", "contactPhone": "+2348012345678", "status": "PENDING_REVIEW", "bankCode": "058", "bankAccountLast4": "6789", "bankAccountName": "ADA OBI", "subaccountCode": "ACCT_…", "verifiedAt": null, "rejectionReason": null, "createdAt": "2026-11-05T09:00:00.000Z" }, "staff": { "id": "…", "email": "owner@adastays.example", "fullName": "Ada Obi", "role": "OWNER" } } }
```

`PATCH /v1/partner/profile` body: `businessName?`, `contactEmail?`, `contactPhone?` (E.164; `null` clears it). At least one field. When the business is `REJECTED`, any accepted change returns it to `PENDING_REVIEW`, clears `rejectionReason` and records `partner.resubmitted`.

`POST /v1/partner/bank-details` body: `{ "bankCode": "058", "accountNumber": "0123456789" }`. The bank code is 3-6 digits (mobile-money banks use six) and the account number must be a 10-digit NUBAN. The backend resolves the account name through Paystack and returns:

```json
{ "data": { "bankCode": "058", "bankAccountLast4": "6789", "bankAccountName": "ADA OBI", "subaccountCode": "ACCT_…" } }
```

- The full account number is sent to Paystack and then discarded. The `Partner` row, the audit diff and the logs contain only `bankCode`, `bankAccountLast4` and `bankAccountName`.
- The settlement subaccount is created on the first save (Paystack needs the full number in hand); later saves while the partner is `PENDING_REVIEW` or `REJECTED` re-point the same subaccount. Approval therefore creates nothing and only checks that a subaccount exists. See ARCHITECTURE.md 6.3 for why.
- Once the partner is `VERIFIED` with a subaccount, `POST` returns `409 CONFLICT` with `details.reason = "bank_details_locked"`; a bank change is a support action.
- Resolution failure is `400 VALIDATION_ERROR` with `details.reason = "account_resolution_failed"`.
- Saving while `REJECTED` resubmits (same rule as the profile).

`GET /v1/partner/banks` returns `{ "data": [ { "name": "Guaranty Trust Bank", "code": "058" } ] }` from Paystack.

`GET /v1/partner/staff` returns `{ "data": [ { "id": "…", "email": "desk@adastays.example", "fullName": "Desk Staff", "role": "FRONT_DESK", "isActive": true, "createdAt": "…" } ] }`.

`POST /v1/partner/staff` body: `{ "email": "desk@adastays.example", "fullName": "Desk Staff", "role": "FRONT_DESK" }`. It creates the Supabase user (email confirmed, no password; the invitee signs in by magic link), the `PartnerStaff` row and the `partner_staff` claim. Emails are lowercased. A duplicate email in the business or an email that already has a Supabase login is `409 CONFLICT` with `details.reason = "email_in_use"` and writes nothing.

`PATCH /v1/partner/staff/:id` body: `fullName?`, `role?`, `isActive?`. `DELETE` soft deletes (`isActive = false`); the person's next request is `403 FORBIDDEN` with `details.reason = "inactive"`. The last active OWNER cannot be demoted or deactivated: `409 CONFLICT` with `details.reason = "last_owner"`. Another business's staff id is `404 NOT_FOUND` (`staff_not_found`). A manager or front-desk caller gets `403 FORBIDDEN` with `details.reason = "wrong_staff_role"`.

Staff of a suspended business are blocked on every request with `403 FORBIDDEN` and `details.reason = "partner_suspended"`.

### Listings

| Method and path | Purpose |
|---|---|
| GET `/v1/partner/listings`, POST `/v1/partner/listings` | List and create (DRAFT) |
| GET/PATCH `/v1/partner/listings/:id` | Read and update. Updating an APPROVED listing's content sends it back to PENDING_REVIEW for text fields only |
| PUT `/v1/partner/listings/:id/translations/:locale` | Set name and description for a locale |
| POST `/v1/partner/listings/:id/images/upload-url` | Signed upload URL for Supabase Storage |
| POST/PATCH/DELETE `/v1/partner/listings/:id/images/:imageId` | Manage image records and order |
| POST `/v1/partner/listings/:id/submit` | Submit for review (triggers Pidgin draft job) |
| PATCH `/v1/partner/listings/:id/points-settings` | `acceptsPoints`, `maxPointsPercent` |

### Inventory

| Method and path | Purpose |
|---|---|
| GET/POST `/v1/partner/listings/:id/room-types`, PATCH/DELETE `.../room-types/:rtId` | Room types with translations |
| PUT `/v1/partner/room-types/:rtId/inventory` | Bulk set a date range: `{ from, to, totalUnits?, priceKobo?, closed? }` |
| GET `/v1/partner/listings/:id/calendar?from&to` | Inventory plus bookings for the calendar view |
| GET/POST `/v1/partner/listings/:id/dining-slots`, PATCH/DELETE `.../dining-slots/:slotId` | Dining slots |
| GET/POST `/v1/partner/listings/:id/sessions`, PATCH/DELETE `.../sessions/:sessionId` | Experience sessions |

### Bookings (PMS)

| Method and path | Purpose |
|---|---|
| GET `/v1/partner/bookings` | Filter by listing, status, date range |
| GET `/v1/partner/bookings/:id` | Detail |
| POST `/v1/partner/bookings/:id/accept` | AWAITING_PARTNER to CONFIRMED |
| POST `/v1/partner/bookings/:id/decline` | Body `{ reason }`. Full refund, points released |
| POST `/v1/partner/bookings/:id/cancel` | Partner cancel, full refund |
| POST `/v1/partner/bookings/:id/no-show` | Dining only |
| POST `/v1/partner/bookings/:id/attended` | Dining only, returns deposit |
| POST `/v1/partner/bookings/manual` | Walk-in or phone booking. Reserves inventory, no payment, `source = PARTNER_MANUAL` |
| GET `/v1/partner/earnings?from&to` | Gross cash, commission, net, by listing and period |

## Admin (role `admin`)

| Method and path | Purpose |
|---|---|
| GET `/v1/admin/partners?status=` | Review queue |
| GET `/v1/admin/partners/:id` | Partner detail with its staff |
| POST `/v1/admin/partners/:id/approve` | Verify partner. Requires a bank subaccount saved through `/v1/partner/bank-details` |
| POST `/v1/admin/partners/:id/reject`, `/suspend` | With reason |
| GET `/v1/admin/listings?status=` | Review queue |
| GET `/v1/admin/listings/:id` | Includes English and Pidgin text side by side |
| PUT `/v1/admin/listings/:id/translations/:locale` | Edit text, mark reviewed |
| POST `/v1/admin/listings/:id/approve`, `/reject`, `/suspend` | Lifecycle |
| GET `/v1/admin/bookings`, GET `/v1/admin/bookings/:id` | Search all bookings |
| POST `/v1/admin/bookings/:id/refund` | Manual refund with reason |
| GET `/v1/admin/payments`, GET `/v1/admin/payment-events` | Payments and webhook log, retry failed events |
| GET `/v1/admin/ledger?partnerId&from&to` | Ledger view and per-partner payable |
| POST `/v1/admin/guests/:id/points-adjustment` | `{ delta, note }`, audited |
| GET/PUT `/v1/admin/settings/:key` | Runtime settings with zod validation |
| GET `/v1/admin/audit-logs` | Filter by entity, actor, date |
| CRUD `/v1/admin/locations` | Manage the location list |

### Admin details

- Settings: `GET` returns `{ "data": { "key": "commissionBps", "value": 1500 } }`, and an unknown key is `404 NOT_FOUND`. `PUT` takes `{ "value": ... }`, validates it against the key's schema (`400 VALIDATION_ERROR` when invalid) and is restricted to admin role `SUPER`. Every write records `settings.updated` with the actor, before and after.
- Partners: `GET /v1/admin/partners` filters with `status` and pages with `limit`/`cursor`; `GET /v1/admin/partners/:id` adds `staff`. `approve` returns `409 SUBACCOUNT_MISSING` when the partner has no saved subaccount, and `409 CONFLICT` (`invalid_status`) unless the partner is `PENDING_REVIEW` or `SUSPENDED`. `reject` takes `{ "reason": "..." }` and only moves `PENDING_REVIEW` to `REJECTED`; `suspend` takes a reason and only moves `VERIFIED` to `SUSPENDED`. Both store the reason in `rejectionReason`. The three actions record `partner.approved`, `partner.rejected` and `partner.suspended`. A rejected partner resubmits through its own profile or bank-details endpoint; a suspended partner can only be approved again by an admin.
- Review actions (approve, reject, suspend) and location writes require admin role `SUPER` or `REVIEWER`; every admin may read. `FINANCE` and `SUPPORT` get `403 FORBIDDEN` with `details.reason = "wrong_admin_role"`.
- Locations: `GET /v1/admin/locations?state=` returns `{ "data": [{ "id": "…", "state": "Lagos", "city": "Ikeja" }] }`. `POST` takes `{ state, city }` and returns `201`; `PATCH /:id` takes `state?`, `city?`; `DELETE /:id` returns `204`. A duplicate pair is `409 CONFLICT` (`duplicate_location`), an unknown id is `404 NOT_FOUND` (`location_not_found`). Writes record `location.created`, `location.updated` and `location.deleted`.
- Every admin mutation writes an `AuditLog` row (`actorType`, `actorId`, `action`, `entityType`, `entityId`, `diff`, `requestId`, `ip`). Action names follow `entity.verb`, for example `settings.updated`, `admin.created`, `partner.approved`, `listing.approved`.

## Booking response shape (guest view)

```json
{
  "id": "uuid",
  "reference": "7EV-K4P9QX",
  "status": "AWAITING_PARTNER",
  "vertical": "STAY",
  "listing": { "id": "uuid", "slug": "...", "name": "..." },
  "checkInDate": "2026-12-20",
  "checkOutDate": "2026-12-23",
  "nightsCount": 3,
  "roomsCount": 1,
  "subtotalKobo": 4500000,
  "pointsApplied": 10000,
  "pointsValueKobo": 1000000,
  "cashAmountKobo": 3500000,
  "depositPoints": 0,
  "holdExpiresAt": null,
  "partnerResponseDeadline": "2026-12-01T16:00:00Z",
  "createdAt": "2026-12-01T12:00:00Z"
}
```

Commission and partner net are never returned to guests. Partner views return `cashAmountKobo`, `commissionKobo` and `partnerNetKobo` plus `pointsValueKobo` as the discount the partner absorbed.
