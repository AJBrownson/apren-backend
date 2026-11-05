# 7even Build Phases and Agent Prompts

How to use: give your agent the repo with these docs in the root. Start with the kickoff prompt, then paste one phase prompt at a time. After each phase: read the diff, run the tests yourself, commit, then move on. Do not let the agent start the next phase on its own.

## Kickoff prompt (paste once)

```
You are the backend engineer for 7even. Read AGENTS.md, ARCHITECTURE.md, PRD.md, schema.prisma, API.md and TESTING.md in full before doing anything. They are the source of truth. Work only on the phase I give you, write tests alongside the code, and finish each phase with the report format in AGENTS.md. If a doc contradicts itself or is missing something that affects money, points, auth or inventory, stop and list the question instead of guessing. Confirm you have read everything by summarizing the booking state machine and the commission formula in five lines.
```

Order matters: each phase depends on the ones before it.

---

## Phase 0: Scaffold and tooling

```
Phase 0. Set up the project.
- TypeScript strict, Express app factory (src/app.ts), server.ts, worker.ts entry (worker can be a stub that starts pg-boss).
- Folder layout from ARCHITECTURE.md section 3.
- Config module parsing env with zod (list in ARCHITECTURE.md 14). Fail fast on missing vars.
- pino logger with redaction and request id middleware. helmet, CORS allowlist, JSON body limit, rate limiter, central error handler returning the error envelope from API.md.
- AppError class, money helpers (BigInt kobo, API serialization), clock module, pagination helper.
- Prisma set up with schema.prisma. Create the initial migration plus a second migration with the raw SQL at the bottom of schema.prisma.
- /health and /ready.
- Vitest, Supertest, Supabase Postgres for tests (no Docker), global test setup (per-worker databases), table truncation helper, and the CI workflow from TESTING.md.
- Provider interfaces and fakes (Paystack, OpenAI, email, push, Supabase admin) as empty-but-typed shells to fill later.
Done when: npm run typecheck, lint and test pass, migrations apply to a fresh database, a test asserts every public table has RLS enabled, /health and /ready work, CI is green.
```

## Phase 1: Auth, actors, settings, audit

```
Phase 1. Auth and foundations. Spec: ARCHITECTURE.md section 8 and 15, PRD AC-1 to AC-5, PA-4, PA-5.
- verifyAccessToken() with jose (JWKS or HS256 by config) and a test verifier.
- authenticate and requireRole middleware. Actor resolution from Guest, PartnerStaff, Admin tables.
- POST /v1/auth/bootstrap, GET /v1/me, PATCH /v1/me. Role claim set through the Supabase admin provider.
- Admin creation script (scripts/create-admin.ts).
- SettingsService: typed settings with defaults from ARCHITECTURE.md 15, zod validation, 60 second cache, GET/PUT /v1/admin/settings/:key.
- AuditLog service used by later phases.
Tests: role matrix (401, 403, 2xx) for every route so far, role from app_metadata only, settings validation, audit rows written.
Done when: all AC and PA-4/PA-5 tests pass and the role-matrix helper exists for reuse.
```

## Phase 2: Partners, admin review, locations

```
Phase 2. Partners and admin review. Spec: PRD PA-1 to PA-3 (partner part), AC-2, AC-5, LS-5.
- POST /v1/partners/register, partner profile, staff management with StaffRole rules.
- POST /v1/partner/bank-details: call Paystack resolve-account through the provider, create (or re-point) the settlement subaccount while the full number is in hand, store bankCode, last 4 digits and account name only.
- Admin: list partners, approve (requires the subaccount saved at bank-details time, then set VERIFIED), reject, suspend. All audited.
- Locations table, seed script for Nigerian states and major cities, GET /v1/locations, admin CRUD.
Tests: ownership (partner A vs B), staff role limits, exactly one subaccount across bank saves and approval, full account number is never persisted, audit entries.
Done when: a partner can register, add bank details, get approved with a subaccount code, and invite staff.
```

## Phase 3: Listings, translations, images

```
Phase 3. Listings. Spec: PRD LS-1 to LS-4, ARCHITECTURE.md section 9.
- Partner CRUD for listings of all three verticals with vertical detail tables.
- Translations (en required, pcm optional), PUT per locale.
- Image upload through Supabase Storage signed URLs (provider interface), image records and ordering.
- Submit for review. Job translate-listing drafts the pcm text with the OpenAI provider and marks isMachineTranslated.
- Admin review: queue, side-by-side en and pcm, edit and mark reviewed, approve, reject, suspend. Approval rules: en text present, partner VERIFIED, subaccount present when the listing can take paid bookings.
- Public GET /v1/listings/:slug with language fallback to en.
- Partner points settings endpoint.
Tests: lifecycle transitions, only APPROVED and VERIFIED visible, language fallback, translation job idempotent, approval rules, audit entries.
Done when: a listing can go from draft to public in both languages.
```

## Phase 4: Inventory

```
Phase 4. Inventory. Spec: PRD IN-1 to IN-4, ARCHITECTURE.md 5.4.
- Room types with translations. RoomInventory per date. Bulk range update endpoint. Calendar endpoint.
- Dining slots and experience sessions CRUD with capacity.
- Job extend-inventory (365 days ahead, never overwrite partner edits).
- Public availability endpoint for all three verticals.
- The three atomic reserve and release functions in the inventory service (single UPDATE ... RETURNING for stays, and the equivalent for dining and experiences), exported for the booking engine. Include the DB CHECK constraints.
Tests: concurrency tests from TESTING.md for reserve (parallel, last unit, multi-night rollback), release restores counters, closed and missing dates, job idempotency.
Done when: reserve and release are proven safe under parallel load.
```

## Phase 5: Search

```
Phase 5. Search. Spec: PRD SE-1 to SE-5, ARCHITECTURE.md section 10.
- SearchService with filters, text search (tsvector plus pg_trgm), availability filtering by dates, sorting, cursor pagination. GET /v1/listings.
- POST /v1/search/ai: OpenAI provider with a JSON schema, zod validation, location checks, clamped numbers, rate limit, 10 minute cache, per-user daily cap. The model output is data only and never reaches SQL as text.
- Use parameterized queries only.
Tests: filter combinations, availability exclusion, English and Pidgin text, typo tolerance, hostile and malformed model output, cache hit, rate limit.
Done when: p95 under 400 ms on a seeded set of 500 listings (add a seed script and a simple timing test).
```

## Phase 6: Points

```
Phase 6. Points ledger. Spec: ARCHITECTURE.md section 7, PRD PT-1 to PT-6.
- PointsService: grant signup bonus (verified email only, once, idempotent), apply (hold) points, release points, earn on completion, deposit hold, return, forfeit, admin adjustment. All inside caller-provided transactions, appending PointsLedger and updating Guest.pointsBalance atomically.
- Guest endpoints GET /v1/points and /v1/points/ledger. Admin adjustment endpoint (audited).
- Nightly points-balance-check job.
Tests: parallel redemptions never go negative, idempotency keys, bonus rules, snapshot of pointValueKobo, expectBalanceConsistent helper.
Done when: the points rules table in ARCHITECTURE.md 7 is fully covered by tests.
```

## Phase 7: Booking engine (no payments yet)

```
Phase 7. Booking engine. Spec: ARCHITECTURE.md section 5 and 6.2, PRD BK-1 to BK-8.
- Pricing function (pure, unit tested): subtotal, pointsApplied, cash, commission, partner net, with all caps and minCashKobo.
- POST /v1/bookings/quote and POST /v1/bookings (idempotent, verified email). One transaction: validate, reserve inventory, price, insert booking rows, hold points or deposit, set holdExpiresAt. Zero-cash bookings skip PENDING_PAYMENT.
- transitionBooking() with the full state table. Release logic on expiry, decline, cancel.
- Cancellation policy function (settings driven) and GET cancellation-preview, POST cancel. For now compute the refund result and leave the Paystack call as a TODO hook that Phase 8 fills.
- Jobs: expire-holds, partner-response-timeout, complete-bookings (including dining auto-attended after 24h).
- Partner accept, decline, cancel, no-show, attended endpoints, and manual booking endpoint.
Tests: the full booking rows of the TESTING.md matrix (state machine table, concurrency, release, idempotency, pricing edge cases, cancellation tiers).
Done when: bookings run end to end with fake payment confirmation helpers used only in tests.
```

## Phase 8: Payments

```
Phase 8. Paystack and the ledger. Spec: ARCHITECTURE.md 6.3 to 6.5, PRD PY-1 to PY-7.
- Paystack provider (real and fake): initialize, verify, refund, resolve account. Check parameter names against current Paystack docs and note any difference in your report.
- POST /v1/bookings/:id/pay (idempotent): Payment row, initialize with subaccount, flat transaction_charge, bearer account.
- POST /v1/webhooks/paystack: raw body, signature check, PaymentEvent insert with unique key, enqueue process-paystack-event, return 200.
- Event processor: charge.success (amount, currency, reference checks), charge.failed, refund events. Transition booking, write ledger entries, store fee. Late payment on expired booking triggers automatic refund.
- Refund service wired into cancel, decline, timeout, partner cancel, admin refund. Refund rows and ledger reversals.
- Jobs: reconcile-payments, ledger-check.
- Admin payments, payment-events (with retry) and ledger endpoints.
Tests: everything in the Payments and webhooks section of TESTING.md.
Done when: a booking can be paid, confirmed, cancelled and refunded with a balanced ledger at every step, and duplicate or parallel webhooks never double process.
```

## Phase 9: Completion, notifications, reminders

```
Phase 9. Notifications. Spec: ARCHITECTURE.md section 12, PRD NT-1 to NT-3.
- Notification service: create in-app rows, enqueue push and email jobs. Event list from ARCHITECTURE.md 12.
- Web push subscribe and delete endpoints, push delivery with web-push provider. Email provider (Resend) with English and Pidgin templates.
- Hook notification calls into booking transitions, listing and partner decisions, completion with points earned.
- send-reminders job (24h before).
- GET /v1/notifications and read endpoints.
Tests: events produce the right notifications per locale, delivery retries, never blocks the request, reminders sent once.
Done when: every state change in the booking flow produces the expected in-app, push and email messages.
```

## Phase 10: Partner console API

```
Phase 10. Partner console (PMS). Spec: PRD PM-1 to PM-4.
- Calendar endpoint joining inventory and bookings, booking list with filters, booking detail.
- Earnings endpoint (gross cash, commission, net, points discount absorbed) by period and listing, matching the ledger.
- FRONT_DESK role limits enforced.
Tests: earnings equal ledger totals, role limits, manual bookings block inventory and appear in the calendar.
Done when: a hotel with no systems can run daily operations from these endpoints.
```

## Phase 11: Reviews

```
Phase 11. Reviews. Spec: PRD RV-1, RV-2.
- POST /v1/bookings/:id/review for COMPLETED bookings, once. Update listing ratingAvg and ratingCount in the same transaction. Public GET /v1/listings/:id/reviews. Admin can hide a review (audited).
Tests: only completed bookings, once per booking, aggregates correct under parallel reviews.
Done when: ratings appear in search sorting.
```

## Phase 12: Hardening and deploy

```
Phase 12. Production readiness.
- Rate limits tuned per route group. Request size limits. Sentry integration.
- Alerts hooks for: webhook signature failures, amount mismatches, ledger imbalance, points drift, dead-letter jobs, refund failures.
- Load test script for search and booking (k6 or autocannon) with results saved in docs.
- Smoke tests for staging.
- render.yaml with the API service, the worker service, env var groups, pre-deploy command for prisma migrate deploy.
- Security review pass against AGENTS.md rules 18 to 21, and a checklist of manual Paystack test-mode scenarios (success, failure, refund on split, duplicate webhook, late payment).
- Update ARCHITECTURE.md with anything that changed during the build.
Done when: staging runs end to end with Paystack test keys and the checklist is complete.
```

---

## Between phases (you)

1. Read the agent's "Decisions needing review" list and answer it.
2. Run `npm run test:cov` yourself.
3. Skim the migration SQL and any raw queries.
4. Commit with a message naming the phase.
