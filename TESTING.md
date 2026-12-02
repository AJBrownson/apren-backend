# 7even Testing Framework

Goal: money, points and inventory are never wrong. Tests are written with the feature, not after. A phase is not done until its tests pass in CI.

## 1. Tooling

| Tool | Use |
|---|---|
| Vitest | Runner, assertions, mocking, coverage (v8) |
| Supertest | HTTP tests against the Express app (`createApp()` without `listen`) |
| Real Postgres | All integration tests run against a real database, never a mock of Prisma |
| Local Postgres | Test database comes from `TEST_DATABASE_URL` (no Docker in this repo) |
| Fake providers | In-memory fakes for Paystack, OpenAI, email, push, Supabase admin |
| @faker-js/faker | Test data in factories |

Why a real database: the bugs that matter here (oversells, lost updates, double webhook processing) only show up with real transactions and constraints.

## 2. Test levels

| Level | Location | What it covers | Speed target |
|---|---|---|---|
| Unit | `src/**/__tests__/*.unit.test.ts` | Pure functions: money math, refund policy, state machine table, zod schemas, signature check | under 2s total |
| Integration | `src/**/__tests__/*.int.test.ts` | Services and HTTP routes with real Postgres and fake providers | seconds to a couple of minutes; local Postgres |
| Concurrency | `*.concurrency.test.ts` (part of integration) | Parallel bookings, parallel webhooks, parallel job runs | included above |
| Contract | `test/contract/` | Response shapes match API.md (zod schemas shared with the app) | included above |
| Smoke (post deploy) | `test/smoke/` | `/health`, `/ready`, one read endpoint against staging | manual or CI on deploy |

Scripts: `npm test` (all), `npm run test:unit`, `npm run test:int`, `npm run test:cov`.

## 3. Database strategy

- Tests run against a real local Postgres database from `TEST_DATABASE_URL` (no Docker in this repo). `npm run db:local:init` creates the cluster, the `seven` role and the `seven_dev`/`seven_test` databases.
- `globalSetup` resets `seven_test`'s `public` schema and applies every migration with `src/database/migrate.ts` (the same runner `npm run db:deploy` uses, so the raw SQL migrations — checks, RLS, tsvector — run too). The runner writes Prisma-compatible `_prisma_migrations` rows.
- The database is not dropped between runs: resetting `public` in a fresh connection is faster and gives the same clean slate.
- `beforeEach` truncates all tables with `TRUNCATE ... RESTART IDENTITY CASCADE` (helper in `test/helpers/db.ts`, tables read from `pg_tables`, `_prisma_migrations` excluded).
- Do not wrap tests in a rolled-back transaction, because concurrency tests need real commits.
- The integration project runs one worker against the single `seven_test` database, with at most 10 Prisma connections (`src/lib/prisma.ts`). One worker keeps concurrent test files from truncating each other's rows.
- `auth.users` does not exist in plain Postgres. Nothing in the schema has an FK to it, so tests do not need it.
- pg-boss is not started in tests. Call job handler functions directly; a unit test stubs `boss.work` to prove the registration wiring.

## 4. Fakes and seams

Every external service is an interface in `src/providers/*`. The container picks the real or fake implementation by env (`NODE_ENV=test` always gets fakes).

- `FakePaystack`: records `initialize` calls (assert `subaccount`, `transaction_charge`, `amount`, `bearer`), generates references, supports `simulateChargeSuccess(reference, { feeKobo })`, `simulateChargeFailed`, `simulateRefundProcessed`. It also records `subaccountsCreated` and `subaccountUpdates` for partner onboarding, and `setResolvedAccountName` / `setResolveFailure` / `setBanks` script the resolve and bank-list outcomes. Call `reset()` in `beforeEach` when a test asserts on recorded calls, because one fake instance is shared by every test in a file while the database is truncated between tests. Helper `signedWebhook(payload)` signs with the test secret so the real signature check runs.
- `FakeOpenAI`: returns scripted JSON for search parsing and Pidgin drafts. Test the invalid-output path too (garbage JSON, unknown city, negative price). Call `reset()` in `beforeEach` when a test asserts on recorded inputs or queues results, because the fake is shared by every test in a file while the database is truncated between tests.
- `FakeEmail`, `FakePush`: collect sent messages in memory.
- `FakeSupabaseAdmin`: in-memory users, `email_confirmed_at`, app_metadata updates, `createUser` for the admin script, and `createSignedUploadUrl` / `publicUrl` for listing images.
- `RecordingJobQueue` (`test/helpers/job-queue.ts`): records `enqueue` calls so a route test can assert the job payload and then run the handler directly. `createTestContext()` returns it as `ctx.jobs`.
- `clock`: services read time from `clock.now()`. Tests set it directly. Use it for hold expiry, deadlines, cancellation tiers, and job windows. Avoid sleeping in tests.
- Auth: tests pass `tokenVerifier` to `createApp` and use `createTestVerifier()`, which decodes a plain JSON token built by `issueTestToken({ sub, email, role, userMetadataRole })`. Factories return an `actor` with a ready `header`. `createTestContext()` (in `test/helpers/app.ts`) wires the app, the real service graph and a `FakeSupabaseAdmin` the test can control, with the rate limiter raised so matrix suites cannot throttle themselves.

## 5. Factories (`test/factories`)

`guest({ verified, points })`, `partner({ status, bankCode, paystackSubaccountCode, … })`, `partnerStaff({ staffRole, partnerStatus, isActive, partnerId })`, `addPartnerStaff(partner, { staffRole })`, `admin({ role, isActive })`, `setSettings(partial)`, `location({ state, city })`, `stayListing(options)`, `diningListing(options)`, `experienceListing(options)`, `roomType(options)`, `inventoryRange(options)`, `diningSlot(options)` and `experienceSession(options)` exist. Later phases add `booking(...)`.

The listing factories write the listing, English translation, vertical details and optional translations/images directly, bypassing the service so a test can seed any status (including `APPROVED`, `SUSPENDED` or soft-deleted). Pass `translations: []` to create a listing without English for approval tests, and `isMachineTranslated` / `reviewedAt` on a `pcm` translation to set up the translation job cases.

`partnerStaff` creates a business plus one login; pass `partnerId` (or use `addPartnerStaff`) for a second owner or a manager on the same business. `partner` creates a business with no login, which is what the admin review tests need.

Factories return the entity plus an `actor` for auth headers. Defaults produce a valid, verified actor so tests only specify what they care about.

## 6. Required test matrix

The role matrix is one table in `src/__tests__/role-matrix.int.test.ts`, driven by `expectRoleMatrix(app, cases, actors)` in `test/helpers/role-matrix.ts`. Every new route adds a row with its expected 401, 403 and 2xx statuses. The helper also asserts the error codes (`UNAUTHENTICATED`, `FORBIDDEN`) and that a rejected call returns no `data`.

Each row must exist before the module is considered done.

### Money and points (unit)
- Commission rounds correctly on odd amounts. Commission is on cash only.
- `pointsApplied` is capped by balance, listing cap, `acceptsPoints`, and `minCashKobo` rule.
- Refund math for each policy tier: cash, commission reversed, partner share, points returned. Total refunded never exceeds paid.
- Earn formula uses snapshotted `pointValueKobo`. Changing the setting later does not change old bookings.

### Booking state machine
- Every allowed transition works. Every disallowed transition throws `INVALID_STATE_TRANSITION` (table-driven test over all status pairs).
- Zero-cash booking skips PENDING_PAYMENT.
- Stale update guard: a second transition from an old status fails cleanly.

### Inventory and concurrency
- N parallel bookings for the last unit: exactly one succeeds, counters equal `totalUnits`, the rest get `ROOM_UNAVAILABLE`. Repeat for dining covers and experience seats.
- Multi-night booking where one night is full: nothing is reserved (rollback).
- Closed date rejects. Missing inventory row rejects.
- Hold expiry, decline, partner cancel and guest cancel each release exactly the reserved units (counters return to the starting values).
- DB CHECK constraints reject manual attempts to oversell.
- Same `Idempotency-Key` twice returns the same booking and reserves once.

### Payments and webhooks
- Initialize sends the right amount, subaccount, flat `transaction_charge`, and `bearer: "account"`.
- Bad signature returns 401 and stores nothing processable.
- Same event delivered twice (and in parallel) processes once.
- `charge.success` with wrong amount or currency does not confirm and raises an alert.
- Instant listing goes to CONFIRMED, request listing to AWAITING_PARTNER.
- Success after hold expiry triggers an automatic refund.
- Missed webhook is caught by `reconcile-payments`.
- Ledger: every transaction balances (debits equal credits). Partner payable equals the sum of booking nets minus refunds.
- Refund lifecycle: PENDING to PROCESSED on event, FAILED path alerts.

### Points
- Signup bonus: not before email verification, once only, safe under parallel calls.
- Balance never negative under parallel redemptions (one wins, others fail with `INSUFFICIENT_POINTS`).
- Applied points are returned on expiry, decline and cancel per tier. Earned points arrive only on completion. Deposit return and forfeit for dining.
- Cached balance equals ledger sum after every scenario (shared assertion helper `expectBalanceConsistent(guestId)`).
- `GET /v1/points` returns the cached balance, its NGN value and the active rules; `GET /v1/points/ledger` is cursor-paginated and filters by reason.
- Admin adjustments allow `SUPER`, `FINANCE` and `SUPPORT`, reject `REVIEWER`, refuse negative balances, are idempotent and write an audit row.

### Auth and security
- Every route has a role test: no token (401), wrong role (403), right role (2xx).
- Ownership: partner A cannot read or change partner B's listing, bookings or inventory. Guest cannot read another guest's booking.
- Unverified email cannot book. Role claim cannot be taken from `user_metadata`.
- Validation rejects unknown fields and bad ids.
- Every table in `public` has RLS enabled.

### Search
- Filters combine correctly. Availability excludes sold-out dates and closed dates.
- Text search finds English and Pidgin text, tolerates a typo.
- Language fallback to English when Pidgin is missing.
- AI search: valid parse returns results; invalid or hostile model output is rejected with a safe error; unknown city is dropped, not passed to SQL.

### Listings and admin
- Only APPROVED listings from VERIFIED, non-suspended partners are public; draft, pending, rejected, suspended, archived and soft-deleted rows are 404.
- Language fallback returns English with `isFallback = true` when the Pidgin row is missing; `?lang=` wins over `Accept-Language`.
- Partner ownership: another business's listing id is 404, and FRONT_DESK cannot write.
- Lifecycle: submit, reject, resubmit, approve and suspend guard the starting status; an English edit on an APPROVED listing resubmits it, while Pidgin, core, image and points edits do not.
- Approval requires English text; a STAY or EXPERIENCE listing requires the partner's Paystack subaccount, while DINING does not. Partner-not-verified and missing-subaccount errors use the documented codes.
- Image paths must stay under `listings/{listingId}/`; the cover is the lowest `(sortOrder, id)` and is recomputed on add, reorder and delete.
- Every admin mutation writes an AuditLog row.

### Partners and locations
- Register is idempotent (201 then 200, one Partner and one PartnerStaff row), an admin token is rejected, and a guest that registers keeps its Guest row while the claim flips to `partner`.
- Ownership: partner A's owner cannot read or mutate partner B's staff; another business's id is 404, not 403.
- Staff roles: OWNER manages staff; MANAGER edits profile and bank details but not staff; FRONT_DESK only reads its profile. The last active OWNER cannot be demoted or deactivated (`last_owner`).
- Invites: a duplicate email or an existing Supabase login is `email_in_use` with no partial rows; a successful invite writes the `partner_staff` claim.
- Bank details: the full account number is absent from the Partner row and from every AuditLog diff; re-saving before approval updates the same subaccount; approval creates no subaccount (exactly one across the whole flow); a verified partner with a subaccount is locked (`bank_details_locked`).
- Admin review: approve requires a subaccount (`SUBACCOUNT_MISSING`), reject only moves PENDING_REVIEW, suspend only moves VERIFIED, and each writes its audit row. Suspended partners are blocked on their next request (`partner_suspended`).
- Locations: the seed is idempotent and covers all 36 states plus the FCT; the public list is grouped and sorted; admin create/update/delete audits and returns `duplicate_location` / `location_not_found`.

### Jobs
- Each job is idempotent (run twice, same result) and safe in parallel (two workers, no double processing).
- `translate-listing` writes one `pcm` row, validates the model output, skips a deleted listing or one without English, and never overwrites human-written or admin-reviewed Pidgin text.
- `extend-inventory` creates missing days only and never overwrites partner edits.
- `points-balance-check` detects cached/ledger drift and writes a `SYSTEM` audit row for each guest whose balance is wrong.

### Contract
- Responses for bookings, listings, points and errors validate against the shared zod schemas that mirror API.md.

## 7. Example tests

Concurrency:

```ts
it('never oversells the last room', async () => {
  const { listing, roomType } = await factories.stayListing({ units: 1 });
  const guests = await Promise.all(
    Array.from({ length: 10 }, () => factories.guest({ verified: true })),
  );

  const results = await Promise.allSettled(
    guests.map((g, i) =>
      bookingService.create(g.actor, {
        listingId: listing.id,
        roomTypeId: roomType.id,
        checkIn: '2026-12-20',
        checkOut: '2026-12-22',
        rooms: 1,
        idempotencyKey: `k-${i}`,
      }),
    ),
  );

  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  const rows = await prisma.roomInventory.findMany({ where: { roomTypeId: roomType.id } });
  expect(rows.filter((r) => r.bookedUnits > 0)).toHaveLength(2); // two nights
  expect(rows.every((r) => r.bookedUnits <= r.totalUnits)).toBe(true);
});
```

Webhook idempotency:

```ts
it('processes a duplicate charge.success once', async () => {
  const booking = await factories.booking({ status: 'PENDING_PAYMENT', cashAmountKobo: 3_500_000n });
  const body = fakePaystack.chargeSuccess(booking, { feeKobo: 52_500n });
  const [a, b] = await Promise.all([postWebhook(body), postWebhook(body)]);
  expect([a.status, b.status]).toEqual([200, 200]);
  await runJob('process-paystack-event');
  expect(await prisma.paymentEvent.count()).toBe(1);
  expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('CONFIRMED');
  await expectLedgerBalanced();
});
```

## 8. Config

`vitest.config.ts` essentials:

```ts
export default defineConfig({
  test: {
    globalSetup: ['./test/setup/global.ts'],
    setupFiles: ['./test/setup/each.ts'],
    pool: 'forks',
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      thresholds: {
        lines: 85,
        'src/modules/bookings/**': { lines: 95, branches: 90 },
        'src/modules/payments/**': { lines: 95, branches: 90 },
        'src/modules/points/**': { lines: 95, branches: 90 },
        'src/modules/inventory/**': { lines: 95, branches: 90 },
      },
    },
  },
});
```

## 9. CI (GitHub Actions)

CI uses the Postgres database in the `TEST_DATABASE_URL` secret. Locally that is `seven_test` on the cluster from `npm run db:local:init`; CI can point the secret at any Postgres. The suite resets the database's `public` schema, so the role does not need `CREATE DATABASE`.

```yaml
name: ci
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    env:
      TEST_DATABASE_URL: ${{ secrets.TEST_DATABASE_URL }}
      NODE_ENV: test
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 24, cache: npm }
      - run: npm ci
      - run: npx prisma generate
      - run: npm run typecheck
      - run: npm run lint
      - run: npm run test:cov
```

Merging to `main` requires green CI. Render deploys only after CI passes.

## 10. Rules for writing tests

- Test behavior through the service or HTTP layer. Do not assert on private helpers.
- One scenario per test, named like a sentence.
- No sleeping. Move the clock.
- No shared state between tests. Factories create what each test needs.
- When a bug is found, add a failing test first, then fix it.
- Do not mock Prisma. Do not mock the database. Mock only providers.
