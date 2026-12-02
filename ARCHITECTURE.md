# 7even Backend Architecture

Status: v1 (MVP, built to scale). Read together with PRD.md, schema.prisma, API.md, TESTING.md and AGENTS.md.

## 1. Summary

One TypeScript Express app (modular monolith) on Render, backed by Postgres (the local cluster in development and tests, Supabase Postgres in production). Supabase Auth issues identities and Express verifies the JWTs. A second Render service runs the same codebase as a background worker using pg-boss on the same Postgres. Paystack takes guest payments and splits the money to hotel subaccounts. A points ledger powers the loyalty system. All guest-facing content exists in English (`en`) and Naija Pidgin (`pcm`).

Three verticals share one booking core:

| Vertical | What is booked | Inventory unit | Payment |
|---|---|---|---|
| STAY | Room types by night | One row per room type per date | Paystack cash, optionally part points |
| DINING | A table at a time slot | Time slot with cover capacity | No cash, points deposit |
| EXPERIENCE | A session | Session with seat capacity | Paystack cash, optionally part points |

## 2. Stack and hosting

| Concern | Choice |
|---|---|
| Language | TypeScript (strict), Node 24 |
| HTTP | Express 4/5, zod for validation |
| ORM | Prisma (raw SQL via `$queryRaw` for atomic inventory updates and search) |
| Database | Postgres (local cluster in development/tests, Supabase in production) |
| Auth | Supabase Auth (email login), JWT verified in Express with `jose` |
| Storage | Supabase Storage (listing images), backend issues signed upload URLs |
| Jobs | pg-boss (Postgres-backed, no Redis) |
| Payments | Paystack (initialize, webhook, verify, refund) |
| AI | OpenAI structured output (search parsing, Pidgin drafts) |
| Email | Resend (behind an `EmailProvider` interface) |
| Push | Web Push (VAPID) via `web-push` |
| Logging | pino, request ids |
| Tests | Vitest, Supertest, real Postgres in tests |
| Hosting | Render: one Web Service (API), one Background Worker (jobs) |

Render notes: do not use a free instance for the API (Paystack webhooks need a service that is awake). Both services deploy from the same repo and image, with different start commands (`npm run start` and `npm run start:worker`).

Database connections:
- Local development and tests use an isolated PostgreSQL cluster created by `scripts/local-db.mjs` (`npm run db:local:init|start|stop|status`). Data lives in `.pgdata` (gitignored) and the server listens on `127.0.0.1:55432`. `DATABASE_URL`/`DIRECT_URL` point at `seven_dev`; `TEST_DATABASE_URL` points at `seven_test`.
- Production can point the same variables at Supabase or any managed Postgres. Check the exact pooler strings in the provider dashboard.
- `DATABASE_URL`: pooled (transaction mode, `pgbouncer=true`) for the API runtime.
- `DIRECT_URL`: session pooler or direct, for `prisma migrate` and for pg-boss (pg-boss needs session-level features).

## 3. Repo layout

```
src/
  app.ts                 Express app factory (no listen)
  server.ts              API entry
  worker.ts              pg-boss worker entry
  config/                env parsing (zod), constants
  lib/                   prisma client, logger, errors, money, time, pagination, i18n
  middleware/            auth, role guards, validate, rate-limit, error handler, request-id
  providers/             paystack/, openai/, email/, push/, supabase/ (interfaces + real + fake)
  modules/
    auth/ guests/ partners/ locations/ admin/ listings/ inventory/ search/
    bookings/ payments/ points/ notifications/ reviews/ settings/
      <module>.routes.ts
      <module>.controller.ts
      <module>.service.ts
      <module>.schemas.ts   (zod)
      <module>.types.ts
      __tests__/
  jobs/                  one file per job + registry
prisma/
  schema.prisma
  migrations/
  sql/                   raw SQL (tsvector, RLS, extensions) applied inside migrations
test/
  setup/ factories/ helpers/
```

## 4. Modules and table ownership

A module writes only to tables it owns. To change another module's data, call its service.

| Module | Owns tables | Responsibility |
|---|---|---|
| auth | (none, reads auth.users via Supabase API) | JWT verification, actor resolution, bootstrap |
| guests | Guest | Profile, locale, email verification state |
| partners | Partner, PartnerStaff | Onboarding, bank/subaccount, staff |
| locations | Location | Public state and city list, admin CRUD, seed |
| admin | Admin, AuditLog | Review queues, overrides, audit |
| listings | Listing, ListingTranslation, ListingImage, StayDetails, DiningDetails, ExperienceDetails | Content, review lifecycle |
| inventory | RoomType, RoomTypeTranslation, RoomInventory, DiningSlot, ExperienceSession | Availability and prices |
| search | (reads only) | Filters, full text, AI query parsing |
| bookings | Booking, BookingItem, BookingNight | State machine, holds, cancellation |
| payments | Payment, PaymentEvent, Refund, LedgerEntry | Paystack, webhooks, ledger |
| points | PointsLedger (and Guest.pointsBalance cache) | Balance, earn, spend, bonus |
| notifications | Notification, PushSubscription | In-app, push, email dispatch |
| reviews | Review | Post-stay reviews |
| settings | AppSetting | Typed, cached runtime config |

## 5. Booking engine

### 5.1 State machine

```
PENDING_PAYMENT --paid, mode INSTANT--> CONFIRMED
PENDING_PAYMENT --paid, mode REQUEST--> AWAITING_PARTNER
PENDING_PAYMENT --hold expires--------> EXPIRED
AWAITING_PARTNER --partner accepts----> CONFIRMED
AWAITING_PARTNER --partner declines---> DECLINED
AWAITING_PARTNER --deadline passes----> DECLINED (auto)
CONFIRMED --guest cancels-------------> CANCELLED_BY_GUEST
CONFIRMED --partner cancels-----------> CANCELLED_BY_PARTNER
CONFIRMED --stay/session done---------> COMPLETED
CONFIRMED --dining, partner marks-----> NO_SHOW
```

Transitions live in one function (`transitionBooking(bookingId, to, actor)`) that validates the move, runs side effects in the same DB transaction, and writes an AuditLog row. No other code assigns `booking.status`.

If `cashAmountKobo` is 0 (dining, or a booking fully paid with points) there is no PENDING_PAYMENT step. The booking goes straight to CONFIRMED or AWAITING_PARTNER inside the creation transaction.

### 5.2 Creating a booking (one DB transaction)

1. Validate listing is APPROVED, dates or slot are valid, party size within limits.
2. Reserve inventory atomically (below). Fail with a typed error if any row cannot be reserved.
3. Compute price, points applied, commission (section 6).
4. Insert Booking, BookingItem, BookingNight rows. Snapshot every money rate used.
5. If points are applied or a deposit is needed, insert PointsLedger rows (negative) and update `Guest.pointsBalance`, rejecting if it would go below zero.
6. Set `holdExpiresAt = now + holdMinutes` if cash is due.

Atomic stay reservation (no read-then-write):

```sql
UPDATE "RoomInventory"
SET "bookedUnits" = "bookedUnits" + $qty
WHERE "roomTypeId" = $roomTypeId
  AND "date" >= $checkIn AND "date" < $checkOut
  AND "closed" = false
  AND "bookedUnits" + $qty <= "totalUnits"
RETURNING "id", "date", "priceKobo";
-- returned row count must equal the number of nights, otherwise throw ROOM_UNAVAILABLE and roll back
```

Dining and experience use the same pattern on `DiningSlot."bookedCovers"` and `ExperienceSession."bookedSeats"`.

Release (hold expiry, decline, cancel) decrements the same counters using the BookingNight rows and the booking's slot or session id, in the same transaction as the status change.

### 5.3 Idempotency and concurrency

- `POST /v1/bookings` and `POST /v1/bookings/:id/pay` require an `Idempotency-Key` header. `Booking` has a unique `(guestId, idempotencyKey)`. A repeat returns the original result.
- Every status change is guarded: `UPDATE ... WHERE id = $id AND status = $expectedStatus`. Zero rows updated means someone else moved it first.
- Jobs that scan for work use `FOR UPDATE SKIP LOCKED` so two workers never take the same row.

### 5.4 Availability data model

Stay inventory is materialized: one `RoomInventory` row per room type per date. A nightly job `extend-inventory` keeps 365 days ahead, copying `totalUnits` and `basePriceKobo` from the RoomType. Partners override any date (price, units, closed). At hundreds of listings this is well under a million rows. A date with no row is not bookable.

## 6. Payments and money

### 6.1 Rules

- All money is an integer number of kobo, stored as `BigInt`, never floats. Column names end in `Kobo`. The API returns integers (safe below 2^53) and uses a helper to serialize BigInt.
- Currency is NGN only in v1. Store `currency` on Booking and Payment anyway.
- Webhooks are the source of truth. The frontend callback URL never changes booking state.
- Every Paystack call and every webhook is idempotent.

### 6.2 Formulas (all rates are snapshotted onto the booking)

```
subtotalKobo     = sum of nightly prices x rooms        (stay)
                 = session price x seats                (experience)
maxPoints        = floor(subtotalKobo * listing.maxPointsPercent / 100 / pointValueKobo)
pointsApplied    = min(requestedPoints, guest balance, maxPoints)   (0 if listing.acceptsPoints is false)
pointsValueKobo  = pointsApplied * pointValueKobo
cashAmountKobo   = subtotalKobo - pointsValueKobo
commissionKobo   = round(cashAmountKobo * commissionBps / 10000)    (default 1500 bps = 15%)
partnerNetKobo   = cashAmountKobo - commissionKobo
```

The hotel absorbs the points discount: it receives cash minus commission, and 7even earns commission on cash only. Cash must be 0 or at least `minCashKobo` (default 10000, which is 100 naira), so adjust `pointsApplied` down if needed.

### 6.3 Paystack flow

Subaccounts are created during onboarding, not at approval. Paystack needs the full account number to create or update a settlement subaccount and the platform must never store it, so the number is only in memory on the `POST /v1/partner/bank-details` request: resolve the account name, call `createSubaccount` (or `updateSubaccount` on the stored code while the partner is still `PENDING_REVIEW`/`REJECTED`), then persist `bankCode`, `bankAccountLast4`, `bankAccountName` and `paystackSubaccountCode` in one transaction. Approval only checks that `paystackSubaccountCode` is present (`409 SUBACCOUNT_MISSING` otherwise); it never has the number and therefore never calls Paystack. `percentage_charge` is `0` because commission is passed per transaction as a flat `transaction_charge` with `bearer: "account"`. Re-check both against live test mode in Phase 8.

1. `POST /v1/bookings/:id/pay` creates a Payment row (status INITIATED, unique `reference`) and calls Paystack Initialize Transaction with: guest email, `amount` = cashAmountKobo, `reference`, `callback_url`, `subaccount` = partner's subaccount code, `transaction_charge` = commissionKobo (flat, in kobo), `bearer: "account"` (so 7even bears the Paystack fee), and metadata `{ bookingId }`. Return `authorization_url`.
2. `POST /v1/webhooks/paystack` uses the raw body. Verify `x-paystack-signature` (HMAC SHA512 of the raw body with the secret key). Insert a PaymentEvent with a unique event key. If it already exists, return 200 and stop. Otherwise enqueue `process-paystack-event` and return 200 immediately.
3. The processor handles `charge.success`: check reference exists, amount equals `cashAmountKobo`, currency NGN. On mismatch, mark the event with an error and alert, do not confirm. On match, in one transaction: Payment SUCCESS (store fee and channel), write ledger entries, move the booking to CONFIRMED or AWAITING_PARTNER.
4. Late payment: if the booking is already EXPIRED when payment succeeds, refund automatically and record why.
5. `reconcile-payments` job verifies INITIATED payments older than 10 minutes via Paystack's verify endpoint, in case a webhook was missed.

Confirm exact parameter names and fee behaviour against the current Paystack docs before coding the provider. Test refunds on split transactions in Paystack test mode early. If refunding the partner's share from the subaccount does not work cleanly, fall back to recording a `PARTNER_PAYABLE` clawback in the ledger and netting it against future settlements.

Paystack settles the partner share directly to the subaccount's bank account, so v1 has no payout table or payout job. The ledger tracks what is owed so reports and disputes can be settled.

### 6.4 Double-entry ledger

Every money event writes balanced rows sharing one `txId` (sum of debits equals sum of credits). Accounts:

`PAYSTACK_CLEARING`, `PARTNER_PAYABLE`, `PLATFORM_REVENUE`, `PAYSTACK_FEE_EXPENSE`.

On payment success: DR PAYSTACK_CLEARING (cash); CR PARTNER_PAYABLE (cash minus commission); CR PLATFORM_REVENUE (commission). When the fee is known: DR PAYSTACK_FEE_EXPENSE; CR PAYSTACK_CLEARING. On refund: reverse proportionally. An invariant test and a nightly check assert that debits equal credits and that PARTNER_PAYABLE per partner matches the sum of their booking nets.

### 6.5 Cancellation and refunds (one platform-wide policy)

Stored in `AppSetting` key `cancellationPolicy` so it is editable without a deploy. Defaults below are placeholders for the owner to confirm.

| Case | Refund of cash | Points |
|---|---|---|
| Stay or experience, cancelled 48h or more before start | 100% | Returned in full |
| 24h to 48h before start | 50% | Returned proportionally |
| Under 24h | 0% | Not returned |
| Partner declines, times out or cancels | 100% | Returned in full |
| Dining, cancelled 2h or more before slot | n/a | Deposit returned |
| Dining, late cancel or no-show | n/a | Deposit forfeited |

Refund math: `refundCash = floor(cashAmountKobo * pct)`, `commissionReversed = round(commissionKobo * pct)`, partner share reversed is the remainder, `pointsReturned = floor(pointsApplied * pct)`.

## 7. Points

- `PointsLedger` is append-only. A row is `(guestId, delta, reason, bookingId?, pointValueKobo snapshot, idempotencyKey)`. Never update or delete a row; reverse with a new row.
- `Guest.pointsBalance` is a cache updated in the same transaction as each ledger insert, with a `CHECK (pointsBalance >= 0)`. A nightly job recomputes from the ledger and alerts on drift.
- Reasons: SIGNUP_BONUS, POINTS_APPLIED (negative at booking creation), POINTS_RELEASED (positive on expiry, decline, cancel), EARN_COMPLETED, DEPOSIT_HELD, DEPOSIT_RETURNED, ADMIN_ADJUSTMENT.
- Earning: when a stay or experience becomes COMPLETED, `earned = floor(cashAmountKobo * earnRateBps / 10000 / pointValueKobo)`. Default `earnRateBps` is 200 (2%). Earning on completion, not at booking, stops cancel-and-rebook farming.
- Signup bonus: granted once per verified email. The bonus is idempotent (`idempotencyKey = signup:{guestId}`). Verification status is checked server-side through the Supabase admin API, never trusted from the client.
- Dining deposit: a reservation holds `reservationPointsCost` points (per listing). If `diningPointsRefundOnAttend` is true (default), the deposit returns when the booking completes. A late cancel or no-show forfeits it (the points are simply spent).
- The value of a point is `pointValueKobo` (default 100). Changing it affects future bookings only because each booking and ledger row snapshots the value used.
- Hotels opt in per listing with `acceptsPoints` and cap exposure with `maxPointsPercent` (default 20).

## 8. Auth and roles

- Frontends use the Supabase client for sign up and sign in (email and password or magic link, email confirmation on). No SMS OTP in v1.
- Express verifies the access token on every request with `jose` (JWKS if the project uses asymmetric keys, otherwise the HS256 secret). Wrap it in `verifyAccessToken()` so the method can change. `SUPABASE_JWT_SECRET` selects HS256; when it is empty the verifier uses the project JWKS. Both paths check the issuer `<SUPABASE_URL>/auth/v1` and audience `authenticated`, so anon and service keys are rejected. The JWKS path is tested against a local key set served on `127.0.0.1`, so the suite never calls Supabase.
- Role lives in `app_metadata.role` (`guest`, `partner`, `partner_staff`, `admin`). Never use `user_metadata`, which users can edit. The backend sets `app_metadata` through the Supabase admin API.
- Actors have separate tables: Guest, Partner (the business), PartnerStaff (every partner-side login, including the owner), Admin. Each has a unique `authUserId` (a uuid pointing at `auth.users`, no FK in Prisma).
- Bootstrap: after first login the frontend calls `POST /v1/auth/bootstrap` (guest) or `POST /v1/partners/register` (partner). These create the row, set the role claim, and grant the signup bonus once email is verified. Admins are created by a script, never by an endpoint: `npm run admin:create -- --email <email> --name "<full name>" [--role SUPER|REVIEWER|FINANCE|SUPPORT] [--auth-user-id <uuid>]`. Without `--auth-user-id` the script creates an email-confirmed Supabase user with no password (magic-link login). Re-running for an existing admin only re-asserts the role claim.
  - Bootstrap verifies the token but does not require an actor row yet. The email and `email_confirmed_at` come from the Supabase admin API, never from the body or the token.
  - It returns `201` when it created the guest and `200` when the guest already existed. It never overwrites an existing role claim, and it refuses a token whose claim is already `partner`, `partner_staff` or `admin` (`FORBIDDEN`, `reason: role_mismatch`).
  - The bonus is idempotent (`idempotencyKey = signup:{guestId}`), so parallel bootstrap calls grant it once. `GET /v1/me` also fills `Guest.emailVerifiedAt` (and grants the bonus) when the guest verifies after bootstrap, so the frontend does not have to time the call.
- Middleware: `authenticate` (verify token, attach `req.actor`), then `requireRole(...)`, then ownership checks inside services (a partner can only touch its own listings). `authenticateToken` verifies without resolving an actor and is used only by bootstrap and partner registration. 401 means the token is untrusted; 403 means it is trusted but there is no usable actor or the role does not match. `details.reason` carries the machine-readable cause.
- Partner onboarding: `POST /v1/partners/register` creates the `Partner` (`PENDING_REVIEW`) and its OWNER `PartnerStaff` row in one transaction, then writes the `partner` claim. It is idempotent (201 create, 200 repeat). An existing guest may register: the `Guest` row stays, but the login now has the `partner` role and the guest endpoints are unavailable, because one login has one role. Invited staff get a Supabase user, a `PartnerStaff` row and the `partner_staff` claim; the invitee signs in by magic link. The Supabase session must be refreshed after either call, because the old access token does not carry the new claim.
- Partner status: `SUSPENDED` blocks every partner-side request in `ActorService` (`403`, `reason: partner_suspended`), even for an active staff row. Deactivated staff (`isActive = false`) are blocked with `reason: inactive`. `OWNER`/`MANAGER` may change the business and bank details; only `OWNER` manages staff (`requireStaffRole`), and the last active owner cannot be removed.
- RLS: enable Row Level Security on every table in `public` with no policies. Prisma connects as a privileged role and bypasses RLS, so the backend works, but the public anon key can read nothing. A test asserts every public table has RLS on.

## 9. Languages (en and pcm)

- Locale enum: `en`, `pcm` (Naija Pidgin).
- Translatable content lives in translation tables (`ListingTranslation`, `RoomTypeTranslation`), not columns on the base row.
- The API reads `Accept-Language` or `?lang=`; unknown values fall back to `en`. If a `pcm` row is missing, return the `en` text.
- On listing submission, a job drafts the `pcm` text with OpenAI and marks it `isMachineTranslated = true`. The job skips a listing with no English text, a soft-deleted listing, a human-written Pidgin row (`isMachineTranslated = false`), and a machine row an admin already reviewed (`reviewedAt` set). A later English edit lets a new draft replace an unreviewed machine row; the partner-written Pidgin text is never overwritten. The job validates the model output with zod before writing. Admin reviews both versions in the review screen. `en` is required for approval, `pcm` is optional.
- The API returns error codes, never display messages, so the frontend maps codes to either language.
- Search indexes both languages. The AI search prompt states that input may be in Pidgin.

## 10. Search

Hundreds of listings means Postgres is enough. No external search engine in v1.

- Filters: state, city, vertical, price range, amenities, guests, rooms.
- Text: a generated `tsvector` column on `ListingTranslation` (config `simple` so both languages index) with a GIN index, plus `pg_trgm` on name for typo tolerance.
- Availability: a SQL query over `RoomInventory` for the requested dates (count of nights available at the requested quantity must equal the number of nights). Dining checks slots on a date, experiences check sessions.
- Sorting: relevance, price low to high, rating.
- Put everything behind `SearchService.search(filters)` so an engine can be added later. Even then, availability stays in Postgres: the engine returns candidates, Postgres filters them.

AI search (`POST /v1/search/ai`):
1. Send the sentence to OpenAI with a JSON schema for filters and today's date in Africa/Lagos.
2. Validate the output with zod. Check state and city against the known location list. Clamp numbers.
3. Run the same `SearchService` call. Return the parsed filters along with results so the UI can show chips the user can edit.
4. The model never writes SQL, never sees the database, and its output is data only. Rate limit per user and per IP, cache by normalized query for 10 minutes, cap daily cost per user.

## 11. Background jobs (pg-boss, run in the worker service)

| Job | Schedule | What it does |
|---|---|---|
| expire-holds | every minute | PENDING_PAYMENT past `holdExpiresAt` becomes EXPIRED, release inventory and points |
| partner-response-timeout | every 5 min | AWAITING_PARTNER past deadline becomes DECLINED, full refund, notify |
| complete-bookings | hourly | CONFIRMED stays and experiences that finished become COMPLETED, earn points. Dining not marked within 24h of the slot counts as attended |
| extend-inventory | nightly | Keep 365 days of RoomInventory rows |
| send-reminders | hourly | Reminder 24h before check-in or slot |
| reconcile-payments | every 15 min | Verify stale INITIATED payments with Paystack |
| process-paystack-event | on demand | Handle webhook events |
| translate-listing | on demand | Draft Pidgin text |
| send-email, send-push | on demand | Deliver notifications with retries |
| points-balance-check | nightly | Compare cached balance with ledger |
| ledger-check | nightly | Verify debits equal credits |

All jobs are idempotent and safe to run twice. Failures retry with backoff, then go to the dead-letter queue and log at error level.

The API and worker use the same code but different entry points: `server.ts` starts pg-boss only to send jobs (`PgBossJobQueue`), while `worker.ts` builds the handler list with `createJobDefinitions` and registers it. `createApp` accepts a `JobQueue`; tests pass a recording queue and call the handler directly, so most tests never start pg-boss.

`translate-listing` takes `{ listingId }`, reads the English row and the current Pidgin row, then upserts `(listingId, locale = pcm)` with `isMachineTranslated = true` and `reviewedAt = null`. It re-checks the Pidgin row inside the write transaction so a human or reviewed row written meanwhile always wins. The audit row is `listing.translation_drafted` with `actorType = SYSTEM` and the model name in `diff`.

`extend-inventory` runs on cron `0 2 * * *` (`Africa/Lagos`) and is also enqueued with `{ roomTypeId }` when a partner creates a room type. It materializes 365 calendar days starting from `todayInLagos(clock.now())` for active room types on non-deleted `STAY` listings using `createMany({ skipDuplicates: true })`, so existing partner overrides (`totalUnits`, `priceKobo`, `closed`) and `bookedUnits` are never overwritten.

`points-balance-check` runs on cron `30 2 * * *` (`Africa/Lagos`) and compares every `Guest.pointsBalance` with `COALESCE(SUM(PointsLedger.delta), 0)`. Any mismatch logs at error level (`alert: "points_balance_drift"`) and records a `SYSTEM` `AuditLog` row (`points.drift_detected`) with `{ cachedBalance, ledgerSum, delta }`.

## 12. Notifications

Chosen for cost: no SMS or WhatsApp in v1.

- In-app: a `Notification` row per event, read through `GET /v1/notifications` (the frontend polls or refetches on push).
- Web push: guests and partners subscribe through the installed app (`PushSubscription`). Used for instant events such as a new booking request.
- Email: Resend through an `EmailProvider` interface. Templates exist in `en` and `pcm`.

Events: booking created, awaiting partner, confirmed, declined, cancelled, reminder, completed with points earned, listing approved or rejected, partner verified. Notification sending never blocks a request: it is always enqueued.

Partners with a PMS login see requests in the app first, with push and email as backup.

## 13. Security

- helmet, strict CORS allowlist, JSON body size limit, rate limits (stricter on auth-adjacent, search/AI and booking routes).
- zod validation on every body, query and param. Unknown fields are rejected.
- Secrets only in env vars, never logged. pino redacts `authorization`, emails in debug logs, and tokens.
- Webhook: raw body, signature check, optional Paystack IP allowlist, replay safe.
- Store only the Paystack subaccount code, bank code, last 4 digits and account name for partners, not full account numbers.
- Admin actions and any money or points override write an AuditLog row.
- Never trust client-supplied prices. Prices and commission are computed server-side from the database.

## 14. Observability and deploy

- `/health` (liveness) and `/ready` (database reachable; reports whether the pg-boss schema exists yet but does not fail on it, because jobs run in the worker service).
- JSON logs with `requestId`, `actorId`, `bookingId` where relevant. Send errors to Sentry.
- Alerts: webhook signature failures, amount mismatches, ledger imbalance, points drift, dead-letter jobs, refund failures.
- CI (GitHub Actions): install, `prisma generate`, typecheck, lint, test against the Postgres in the `TEST_DATABASE_URL` secret. Locally that is `seven_test` on the cluster from `npm run db:local:init`; CI can point the secret at any Postgres. Render deploys `main` after CI passes.
- Migrations are forward-only and applied in the Render pre-deploy command with `npm run db:deploy`.
- `npm run db:deploy` runs `src/database/migrate.ts` rather than `prisma migrate deploy`. The runner also exists for the production Supabase pooler, where Prisma Migrate cannot hold its advisory lock across server sessions and fails with P1002 after applying the DDL. The runner applies one migration per transaction and records the same `_prisma_migrations` rows (same sha256 checksums), so `prisma migrate deploy` and the runner can follow each other. On the local cluster either command works. `npm run db:deploy:prisma` still runs the Prisma command for a direct (non-pooled) connection. `npm run db:migrate` (`prisma migrate dev`) needs a direct connection too; on the hosted project, generate migration SQL with `prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script` (or an equivalent diff) and add it as a new folder.
- `npm run db:seed:locations` seeds the 36 states plus the Federal Capital Territory and their major cities. It is idempotent (`createMany` with `skipDuplicates`), so it is safe to run on every deploy and after adding a city to `src/modules/locations/locations.data.ts`.
- `npm run db:seed:search` seeds 500 approved listings (stays, dining, experiences) with English and Pidgin translations, room types, multi-day stay inventory, dining slots and experience sessions for local search development and the p95 < 400 ms benchmark.
- Prisma 7 keeps the datasource URL out of `schema.prisma`: `prisma.config.ts` reads `DIRECT_URL ?? DATABASE_URL` for the CLI, and `src/lib/prisma.ts` passes `DATABASE_URL` to the `pg` driver adapter at runtime.

Environment variables: `NODE_ENV`, `PORT`, `DATABASE_URL`, `DIRECT_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` (default `listing-images`), `SUPABASE_JWT_SECRET` (if HS256), `PAYSTACK_SECRET_KEY`, `PAYSTACK_CALLBACK_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `RESEND_API_KEY`, `EMAIL_FROM`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CORS_ORIGINS`, `SENTRY_DSN`, `LOG_LEVEL`, `TEST_DATABASE_URL` (tests only: the dedicated test database; the suite resets its `public` schema, so no `CREATE DATABASE` privilege is needed).

`OPENAI_API_KEY`, the `RESEND_*`, `VAPID_*` and `SENTRY_DSN` values are optional until their phase lands. `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PAYSTACK_SECRET_KEY`, `PAYSTACK_CALLBACK_URL` and `CORS_ORIGINS` are required outside tests, and the process refuses to start if one is missing.

Listing images use a public Supabase Storage bucket named by `SUPABASE_STORAGE_BUCKET`. The API calls the Storage REST API with the service role key to create a short-lived signed upload URL, the client uploads the binary directly, then the API registers the path and computes the public read URL. The bucket must exist and allow public reads; a private bucket would need signed read URLs, which are not implemented. The service role key stays on the server and is never sent to the browser.

pg-boss connects with `DIRECT_URL` because it holds a session-level connection: the local cluster in development, the Supabase session pooler or a direct connection in production. The API's ordinary Prisma traffic can use `DATABASE_URL` (the local cluster in development, the transaction pooler in production).

## 15. Runtime settings (AppSetting, editable by admin)

| Key | Default |
|---|---|
| commissionBps | 1500 |
| pointValueKobo | 100 |
| signupBonusPoints | 500 (placeholder, owner to set) |
| earnRateBps | 200 |
| holdMinutes | 15 |
| partnerResponseHours | 4 (placeholder) |
| minCashKobo | 10000 |
| defaultMaxPointsPercent | 20 |
| diningPointsRefundOnAttend | true |
| cancellationPolicy | see 6.5 |

Settings are cached in memory for 60 seconds and validated with zod on write. Reads re-validate too, so a hand-edited row falls back to its default instead of reaching business logic. Writes are restricted to admin role `SUPER` and every write records `settings.updated` in the AuditLog in the same transaction.

`pointValueKobo` and `minCashKobo` are stored and validated as integers; code converts them to `bigint` kobo before any arithmetic.

`cancellationPolicy` is a JSON object validated on write:

```json
{
  "stayOrExperienceTiers": [
    { "hoursBeforeStart": 48, "cashRefundPercent": 100, "pointsRefundPercent": 100 },
    { "hoursBeforeStart": 24, "cashRefundPercent": 50, "pointsRefundPercent": 50 },
    { "hoursBeforeStart": 0, "cashRefundPercent": 0, "pointsRefundPercent": 0 }
  ],
  "partnerCancelled": { "cashRefundPercent": 100, "pointsRefundPercent": 100 },
  "dining": { "cancelHoursBeforeSlot": 2 }
}
```

Tiers must be strictly descending by `hoursBeforeStart`; percentages are integers from 0 to 100. Phase 6 reads this shape, and the owner can change the numbers without a deploy.

## 16. Decision log

| Decision | Why |
|---|---|
| Modular monolith | Solo dev, one deploy, boundaries enforced by module rules |
| Supabase Auth | Already on Supabase, avoids building auth, email flows and sessions |
| Email login, no SMS | SMS OTP costs money at every login |
| Postgres search, no engine | Hundreds of listings, interface keeps the door open |
| pg-boss | No Redis to run or pay for |
| Subaccount split with per-transaction commission | Points change the cash amount, so a fixed percentage on the subaccount would be wrong |
| Subaccount created on bank-details save, not on approval | The full account number may only live in memory, and the admin approval call does not have it; approval verifies that the code exists |
| One login has one role | Supabase `app_metadata.role` is a single value; a guest who becomes a partner keeps the row but loses the guest endpoints |
| Materialized per-date inventory | Simple atomic reservation and simple search SQL |
| Append-only points and money ledgers | Auditable, easy to reconcile, safe to change rates |
| Partner app is a client of the same API | One backend, no duplicate logic |
| One detail table per listing vertical | Keeps stay, dining and experience fields typed and avoids a sparse wide table |
| Machine Pidgin never overwrites human or reviewed text | The partner and admin remain the source of truth; the job only fills an absent or stale unreviewed draft |
| Public bucket plus signed upload URLs | The browser uploads directly; the service role key never leaves the server and no image proxy is needed |
| English edits on a live listing resubmit; core, image and points edits stay live | Reviewers must see changed public-facing text, but fixing a photo order should not take a listing offline |
| Dining approves without a Paystack subaccount | Reservations take points or no cash, so there is no split payment to settle |

## 17. Known risks

1. Hotels fund points they did not issue. Mitigated by `acceptsPoints` and `maxPointsPercent`, but expect partner pushback.
2. Refund behaviour on Paystack split transactions needs early testing.
3. Building a PMS and marketplace as one person is a lot. Phase the work (see PHASES.md) and ship the partner calendar and confirm flow before deeper PMS features.
4. Pidgin quality from machine drafts. Keep the human review step.
5. Partners with unreliable internet. Keep the partner app light and make confirm actions one tap.
