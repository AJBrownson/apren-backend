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
| GET `/v1/listings/:slug` | Listing detail with translations resolved, images and vertical details. Only APPROVED listings from VERIFIED partners |
| GET `/v1/listings/:id/availability` | Stays: `roomTypeId`, `from`, `to`, returns per-date units and prices. Dining: `date`, returns slots. Experience: `from`, `to`, returns sessions |
| POST `/v1/search/ai` | Body `{ query, lang? }`. Returns `{ interpretedFilters, results, nextCursor }`. Rate limited |
| GET `/v1/listings/:id/reviews` | Public reviews |

### Locations details

`GET /v1/locations` needs no token and returns the states with their cities, both alphabetical:

```json
{ "data": [ { "state": "Lagos", "cities": ["Badagry", "Epe", "Ikeja", "Ikorodu", "Lagos Island", "Lekki"] } ] }
```

The list comes from the `Location` table. Seed it with `npm run db:seed:locations` (idempotent: it only inserts missing state/city pairs).

### Search details

`GET /v1/listings` is public and returns `{ data: [...], nextCursor: string | null }` containing only `APPROVED`, non-deleted listings from `VERIFIED` partners:

- Query parameters (`.strict()`): `vertical` (`STAY` | `DINING` | `EXPERIENCE`), `state`, `city`, `q`, `checkIn` (`YYYY-MM-DD`), `checkOut` (`YYYY-MM-DD`), `date` (`YYYY-MM-DD`), `guests` (`1..100`), `rooms` (`1..50`), `minPriceKobo`, `maxPriceKobo`, `amenities` (comma-separated or repeated query values), `sort` (`relevance` | `price_asc` | `price_desc` | `rating`), `limit` (`1..100`, default `20`), `cursor` and `lang` (`en` | `pcm`).
- `checkIn` and `checkOut` must be sent together with `checkOut > checkIn` and at most `366` nights (`400 VALIDATION_ERROR` otherwise).
- Availability, guest/room capacity and price filters are evaluated per candidate unit (`RoomType` + `RoomInventory` for `STAY`, `DiningSlot` + `DiningDetails.maxPartySize` for `DINING`, `ExperienceSession` for `EXPERIENCE`) so a listing only matches when the same unit satisfies availability, capacity and price simultaneously.
- Text search (`q`) combines PostgreSQL full-text search on `ListingTranslation.searchVector` (`simple` config across `en` and `pcm`) with `pg_trgm` similarity/word-similarity for typo tolerance.
- Each result item has `{ id, slug, vertical, bookingMode, state, city, area, amenities, acceptsPoints, maxPointsPercent, ratingAvg, ratingCount, coverImageUrl, priceFromKobo, translation: { locale, name, description, isFallback }, partner: { id, businessName }, details }`.

`POST /v1/search/ai` takes `{ query, lang? }` (`.strict()`) and returns `{ data: { interpretedFilters, results, nextCursor } }`:

- Sends `query`, `locale` and `todayInLagos(clock.now())` to OpenAI with a strict JSON schema (`search_filters`).
- Validates the raw model output with zod (`.strict()`), rejects negative prices or hostile SQL/control tokens with `503 AI_SEARCH_UNAVAILABLE` (`details.reason = "invalid_model_output"` or `"provider_error"`), drops unknown states/cities against `LocationsService` (`null`), and clamps numbers (`guests` `1..50`, `rooms` `1..20`, `minPriceKobo`/`maxPriceKobo` `0..5_000_000_000`).
- Caches `interpretedFilters` by normalized `(today, query)` for 10 minutes (`clock.now()`), rate-limits per IP and per user (`429 RATE_LIMITED`, `details.reason = "ai_search_rate_limited"`), and enforces a per-user daily cap in `Africa/Lagos` (`429 RATE_LIMITED`, `details.reason = "ai_search_daily_cap_exceeded"`).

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

### Points details

`GET /v1/points` requires role `guest` and returns the caller's cached balance, its NGN value at the current `pointValueKobo` rate, and the active points rules from `AppSetting`:

```json
{
  "data": {
    "guestId": "…",
    "pointsBalance": 500,
    "balanceValueKobo": 50000,
    "pointValueKobo": 100,
    "rules": {
      "pointValueKobo": 100,
      "earnRateBps": 200,
      "signupBonusPoints": 500,
      "defaultMaxPointsPercent": 20,
      "minCashKobo": 10000,
      "diningPointsRefundOnAttend": true
    }
  }
}
```

`GET /v1/points/ledger?reason=&limit=20&cursor=` requires role `guest` and returns `{ "data": [...], "nextCursor": string | null }`, newest first (`createdAt DESC, id DESC`). Optional `reason` filters by `SIGNUP_BONUS`, `POINTS_APPLIED`, `POINTS_RELEASED`, `EARN_COMPLETED`, `DEPOSIT_HELD`, `DEPOSIT_RETURNED` or `ADMIN_ADJUSTMENT`. Each entry includes `{ id, guestId, delta, reason, bookingId, pointValueKobo, note, createdAt }`, where `pointValueKobo` is the value snapshotted on that ledger row.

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
| DELETE `/v1/partner/listings/:id` | APPROVED archives; DRAFT/REJECTED/ARCHIVED soft deletes |
| PUT `/v1/partner/listings/:id/translations/:locale` | Set name and description for a locale |
| POST `/v1/partner/listings/:id/images/upload-url` | Signed upload URL for Supabase Storage |
| POST `/v1/partner/listings/:id/images` | Register an uploaded image |
| PATCH/DELETE `/v1/partner/listings/:id/images/:imageId` | Manage image records and order |
| POST `/v1/partner/listings/:id/submit` | Submit for review (triggers Pidgin draft job) |
| PATCH `/v1/partner/listings/:id/points-settings` | `acceptsPoints`, `maxPointsPercent` |

#### Listing details

Listing routes require partner role `OWNER` or `MANAGER`; `FRONT_DESK` gets `403 FORBIDDEN` with `details.reason = "wrong_staff_role"`. A partner only sees its own rows; another partner's id is `404 NOT_FOUND` (`listing_not_found`).

`GET /v1/partner/listings?status=&vertical=&limit=&cursor=` returns `{ "data": [...], "nextCursor": "..." }`, newest edit first. Each summary has `id`, `slug`, `vertical`, `status`, `name` (English), `state`, `city`, `coverImageUrl`, `rejectionReason` and `updatedAt`.

`POST /v1/partner/listings` is a discriminated union on `vertical` (`.strict()`):

```json
{
  "vertical": "STAY",
  "name": "Ada Garden Suites",
  "description": "A quiet garden stay a short drive from the airport.",
  "state": "Lagos",
  "city": "Ikeja",
  "area": "Lekki",
  "addressLine": "14 Garden Avenue",
  "latitude": 6.6,
  "longitude": 3.35,
  "amenities": ["WiFi", "Pool"],
  "bookingMode": "REQUEST",
  "stayDetails": { "propertyType": "Hotel", "checkInTime": "14:00", "checkOutTime": "11:00", "starRating": 4 }
}
```

- `DINING` takes `diningDetails`: `cuisine` (1–10 strings), `priceRange` (1–4, nullable), `maxPartySize` (default 8), `reservationPointsCost` (default 0).
- `EXPERIENCE` takes `experienceDetails`: `category`, `durationMins` (15–10080), `meetingPoint` (nullable) and `minAge` (nullable).
- `state` and `city` must be a pair from `GET /v1/locations`, or the response is `400 VALIDATION_ERROR` with `details.reason = "unknown_location"`. `latitude` and `longitude` are optional but must be sent together.
- The server creates the row as `DRAFT` with an English translation, `maxPointsPercent` from the `defaultMaxPointsPercent` setting, and a public slug (readable words plus a random suffix). It records `listing.created`.
- The response is the full listing shape: `id`, `slug`, `vertical`, `status`, `bookingMode`, address fields, `amenities`, `acceptsPoints`, `maxPointsPercent`, `coverImageUrl`, rating fields, `rejectionReason`, `reviewedAt`, `createdAt`, `updatedAt`, `translations: { en, pcm }`, ordered `images`, and `details` for the vertical.

`PATCH /v1/partner/listings/:id` takes `state?`, `city?`, `area?`, `addressLine?`, `latitude?`, `longitude?`, `amenities?`, `bookingMode?` and the matching vertical details object. Vertical details for the wrong vertical are `400 VALIDATION_ERROR` (`vertical_details_mismatch`). Name and description live only in translations. Core, image and points changes stay live on an `APPROVED` listing; text changes go through the translation endpoint below. Every write on a `SUSPENDED` listing is `409 CONFLICT` (`listing_suspended`).

`DELETE /v1/partner/listings/:id` returns `204`. `APPROVED` becomes `ARCHIVED` (still resubmittable, no soft delete, action `listing.archived`); `DRAFT`, `REJECTED` and `ARCHIVED` set `deletedAt` (`listing.deleted`); `PENDING_REVIEW` and `SUSPENDED` are `409 CONFLICT` (`invalid_status`).

`PUT /v1/partner/listings/:id/translations/:locale` (`en` or `pcm`) takes `{ "name": "...", "description": "..." }` and stores human text (`isMachineTranslated = false`, `reviewedAt = null`). Changing the English text of an `APPROVED` listing moves it back to `PENDING_REVIEW` and enqueues `translate-listing`; changing only Pidgin leaves the listing live. The response is the translation row: `{ "data": { "name", "description", "isMachineTranslated", "reviewedAt" } }`.

`POST /v1/partner/listings/:id/submit` moves `DRAFT`, `REJECTED` or `ARCHIVED` to `PENDING_REVIEW`, clears the rejection reason and enqueues `translate-listing`. Submitting a listing already `PENDING_REVIEW` is idempotent and enqueues again. `APPROVED` and `SUSPENDED` are `409 CONFLICT` (`invalid_status` or `listing_suspended`); a listing without English text is `409 CONFLICT` (`english_required`). The response is the full listing. Action: `listing.submitted`.

`PATCH /v1/partner/listings/:id/points-settings` takes `{ "acceptsPoints": true, "maxPointsPercent"?: 25 }`. With `acceptsPoints = true` and no explicit cap, the server keeps the current cap or uses `defaultMaxPointsPercent`. Disabling points sets the cap to 0. Response: `{ "data": { "acceptsPoints", "maxPointsPercent" } }`. Action: `listing.points_settings_updated`.

Images:

1. `POST /v1/partner/listings/:id/images/upload-url` takes `{ "fileName": "pool.jpg", "contentType": "image/jpeg" }` (JPEG, PNG or WebP) and returns `{ "data": { "path", "signedUrl", "token", "publicUrl" } }`. The client `PUT`s the binary to `signedUrl`.
2. `POST /v1/partner/listings/:id/images` takes `{ "path": "<the returned path>", "altText"?: "...", "sortOrder"?: 0 }`, verifies the path is under `listings/{listingId}/`, computes the public URL on the server and returns `201`. `sortOrder` defaults to one past the current maximum.
3. `PATCH .../images/:imageId` takes `altText?` and/or `sortOrder?`; `DELETE .../images/:imageId` returns `204`. The cover is always the image with the lowest `(sortOrder, id)` and is recomputed on every add, reorder and delete.

Errors: `400 VALIDATION_ERROR` (`image_path_invalid`), `404 NOT_FOUND` (`image_not_found`) and `503 SERVICE_UNAVAILABLE` (`storage_unavailable`). Image changes record `listing.image_added`, `listing.image_updated` and `listing.image_removed`, and never change the listing status.

`GET /v1/listings/:slug` is public. It only returns an `APPROVED` listing from a `VERIFIED`, non-suspended partner that is not soft-deleted; every other case is `404 NOT_FOUND` (`listing_not_found`). It returns `id`, `slug`, `vertical`, `bookingMode`, address fields, `amenities`, `acceptsPoints`, `maxPointsPercent`, rating fields, `coverImageUrl`, ordered `images`, `details`, `partner: { id, businessName }`, and `translation: { locale, name, description, isFallback }`. `?lang=pcm` or `Accept-Language` selects Pidgin; when the Pidgin row is missing or blank the response falls back to English with `locale = "en"` and `isFallback = true`. Draft, pending, rejected, suspended and archived listings are never exposed, and the response does not include `status` or `rejectionReason`.

### Inventory

| Method and path | Purpose |
|---|---|
| GET/POST `/v1/partner/listings/:id/room-types`, PATCH/DELETE `.../room-types/:rtId` | Room types with translations |
| PUT `/v1/partner/room-types/:rtId/inventory` | Bulk set a date range: `{ from, to, totalUnits?, priceKobo?, closed? }` |
| GET `/v1/partner/listings/:id/calendar?from&to` | Inventory plus bookings for the calendar view |
| GET/POST `/v1/partner/listings/:id/dining-slots`, PATCH/DELETE `.../dining-slots/:slotId` | Dining slots |
| GET/POST `/v1/partner/listings/:id/sessions`, PATCH/DELETE `.../sessions/:sessionId` | Experience sessions |

#### Inventory details

Room-type, bulk-inventory, dining-slot and experience-session endpoints require partner role `OWNER` or `MANAGER`; `FRONT_DESK` gets `403 FORBIDDEN` (`wrong_staff_role`). `GET /v1/partner/listings/:id/calendar` is open to all active staff roles (`OWNER`, `MANAGER`, `FRONT_DESK`). Using an inventory route for the wrong vertical returns `400 VALIDATION_ERROR` (`vertical_mismatch`). Any write on a `SUSPENDED` listing returns `409 CONFLICT` (`listing_suspended`).

- Room types (`STAY` only):
  - `GET /v1/partner/listings/:id/room-types` returns active room types (`?includeInactive=true` includes soft-deleted ones) with `{ id, listingId, name, description, maxGuests, totalUnits, basePriceKobo, isActive, createdAt, translations: { en, pcm } }`.
  - `POST /v1/partner/listings/:id/room-types` takes `{ name, description?, maxGuests, totalUnits, basePriceKobo, translations?: { pcm?: { name, description? } } }`, creates the room type with its English (and optional Pidgin) translation, enqueues `extend-inventory` (`{ roomTypeId }`), audits `inventory.room_type_created` and returns `201`.
  - `PATCH /v1/partner/listings/:id/room-types/:rtId` updates `name?`, `description?`, `maxGuests?`, `totalUnits?`, `basePriceKobo?` and/or `translations?: { en?, pcm? }` (`inventory.room_type_updated`).
  - `DELETE /v1/partner/listings/:id/room-types/:rtId` soft-deletes (`isActive = false`), audits `inventory.room_type_deleted` and returns `204`.
- Bulk stay inventory:
  - `PUT /v1/partner/room-types/:rtId/inventory` takes `{ from, to, totalUnits?, priceKobo?, closed? }` (`YYYY-MM-DD`, inclusive `[from, to]`, up to 366 days, at least one override field). Missing dates in the range are created from the room type defaults plus the supplied overrides; existing dates keep any field not sent in the request and keep `bookedUnits`. Lowering `totalUnits` below any date's `bookedUnits` returns `409 CONFLICT` (`total_units_below_booked`). Audits `inventory.room_inventory_updated` and returns `{ data: { roomTypeId, from, to, daysUpdated, days } }`.
- Dining slots (`DINING` only):
  - `GET /v1/partner/listings/:id/dining-slots?from=&to=` filters by optional `YYYY-MM-DD` bounds in `Africa/Lagos`.
  - `POST` takes `{ startsAt, durationMins?: 90, capacity, closed?: false }` and returns `201` (`inventory.dining_slot_created`). A duplicate `(listingId, startsAt)` is `409 CONFLICT` (`duplicate_slot`).
  - `PATCH .../dining-slots/:slotId` updates `startsAt?`, `durationMins?`, `capacity?`, `closed?` (`inventory.dining_slot_updated`); setting `capacity < bookedCovers` returns `409 CONFLICT` (`capacity_below_booked`).
  - `DELETE .../dining-slots/:slotId` returns `204` (`inventory.dining_slot_deleted`), or `409 CONFLICT` (`slot_has_bookings`) when covers are booked or a booking item references the slot.
- Experience sessions (`EXPERIENCE` only):
  - `GET /v1/partner/listings/:id/sessions?from=&to=` filters by optional `YYYY-MM-DD` bounds in `Africa/Lagos`.
  - `POST` takes `{ startsAt, endsAt?, capacity, priceKobo, closed?: false }` (`endsAt` defaults to `startsAt + listing.experienceDetails.durationMins`), audits `inventory.session_created` and returns `201`. Duplicate `(listingId, startsAt)` is `409 CONFLICT` (`duplicate_session`).
  - `PATCH .../sessions/:sessionId` updates `startsAt?`, `endsAt?`, `capacity?`, `priceKobo?`, `closed?` (`inventory.session_updated`); `endsAt <= startsAt` is `400 VALIDATION_ERROR` (`invalid_time_range`) and `capacity < bookedSeats` is `409 CONFLICT` (`capacity_below_booked`).
  - `DELETE .../sessions/:sessionId` returns `204` (`inventory.session_deleted`), or `409 CONFLICT` (`session_has_bookings`) when seats are booked or a booking item references the session.
- Partner calendar:
  - `GET /v1/partner/listings/:id/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD` returns `{ data: { listingId, vertical, from, to, roomTypes, diningSlots, sessions, bookings } }`, joining materialized inventory in `[from, to]` with non-cancelled/non-expired/non-declined bookings overlapping the window.
- Public availability:
  - `GET /v1/listings/:id/availability` is public and requires the listing to be `APPROVED` (not soft-deleted) under a `VERIFIED` partner (`404 NOT_FOUND` `listing_not_found` otherwise).
  - `STAY`: requires `roomTypeId`, `from`, `to` (`400 VALIDATION_ERROR` `missing_stay_availability_params` when omitted) and returns `{ listingId, vertical: "STAY", roomTypeId, roomType, from, to, dates }` with localized room-type text (`en` / `pcm` with fallback to `en`) and per-date `totalUnits`, `bookedUnits`, `availableUnits`, `priceKobo`, `closed` and `available`.
  - `DINING`: requires `date` (`YYYY-MM-DD` in `Africa/Lagos`, `missing_dining_availability_params` when omitted) and returns `{ listingId, vertical: "DINING", date, slots }`.
  - `EXPERIENCE`: requires `from`, `to` (`YYYY-MM-DD` in `Africa/Lagos`, `missing_experience_availability_params` when omitted) and returns `{ listingId, vertical: "EXPERIENCE", from, to, sessions }`.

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
- Listings: `GET /v1/admin/listings?status=&vertical=&partnerId=&limit=&cursor=` returns summaries with the English name and `partner: { id, businessName, status, hasSubaccount }`. `GET /v1/admin/listings/:id` adds both translations, ordered images, vertical details, rating fields and the partner's `contactEmail`, `contactPhone` and `paystackSubaccountCode`.
- `PUT /v1/admin/listings/:id/translations/:locale` takes `{ name, description }`, stamps `reviewedAt` and records `listing.translation_updated`. Changing the text sets `isMachineTranslated = false`; accepting the draft unchanged keeps the machine flag. The listing status is unchanged, so an admin can fix text before approving.
- `POST /v1/admin/listings/:id/approve` accepts `PENDING_REVIEW` or `SUSPENDED` (reinstatement) and returns the updated detail. It checks, in order: English name and description present (`409 CONFLICT`, `english_required`), partner `VERIFIED` (`409 PARTNER_NOT_VERIFIED`), and for `STAY`/`EXPERIENCE` a saved Paystack subaccount (`409 SUBACCOUNT_MISSING`); `DINING` does not need one. Approval sets the listing and its English translation `reviewedAt` and clears `rejectionReason`. Action: `listing.approved`.
- `POST /v1/admin/listings/:id/reject` takes `{ reason }` and only moves `PENDING_REVIEW` to `REJECTED`; `POST /v1/admin/listings/:id/suspend` takes `{ reason }` and only moves `APPROVED` to `SUSPENDED`. Both store the reason in `rejectionReason`, stamp `reviewedAt` and record `listing.rejected` / `listing.suspended`. Any other starting status is `409 CONFLICT` (`invalid_status`).
- Locations: `GET /v1/admin/locations?state=` returns `{ "data": [{ "id": "…", "state": "Lagos", "city": "Ikeja" }] }`. `POST` takes `{ state, city }` and returns `201`; `PATCH /:id` takes `state?`, `city?`; `DELETE /:id` returns `204`. A duplicate pair is `409 CONFLICT` (`duplicate_location`), an unknown id is `404 NOT_FOUND` (`location_not_found`). Writes record `location.created`, `location.updated` and `location.deleted`.
- Points adjustments: `POST /v1/admin/guests/:id/points-adjustment` requires admin role `SUPER`, `FINANCE` or `SUPPORT` (`REVIEWER` gets `403 FORBIDDEN`, `wrong_admin_role`). Body: `{ "delta": -100, "note": "Goodwill adjustment", "idempotencyKey"?: "..." }` (`delta` non-zero integer, `note` 3–500 chars; optional `Idempotency-Key` header or `idempotencyKey` body field). Rejects unknown guests (`404 NOT_FOUND`, `guest_not_found`), soft-deleted guests (`409 CONFLICT`, `guest_deleted`), and negative adjustments that would take `pointsBalance` below zero (`409 INSUFFICIENT_POINTS`). Appends an `ADMIN_ADJUSTMENT` row to `PointsLedger`, updates `Guest.pointsBalance` and records `points.adjusted` in the same transaction. Returns `{ "data": { "guestId", "pointsBalance", "ledgerEntry" } }`.
- Every admin mutation writes an `AuditLog` row (`actorType`, `actorId`, `action`, `entityType`, `entityId`, `diff`, `requestId`, `ip`). Action names follow `entity.verb`, for example `settings.updated`, `admin.created`, `partner.approved`, `listing.approved`, `points.adjusted`.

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
