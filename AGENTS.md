# AGENTS.md: 7even backend

You are building the backend for 7even, a Nigeria-first platform for booking stays, restaurant reservations and local experiences. Before writing code, read ARCHITECTURE.md, PRD.md, schema.prisma, API.md and TESTING.md. Work one phase at a time from PHASES.md. Stop at the end of a phase and report.

## Stack

TypeScript (strict), Node 24, Express, Prisma, Postgres (local in development/tests, Supabase in production) and Supabase Auth, pg-boss, Paystack, OpenAI, Resend, web-push, zod, pino, Vitest, Supertest. Hosted on Render (API service and worker service).

If the installed Prisma version is 7 or newer, datasource URLs live in `prisma.config.ts` instead of the schema. Adapt without changing the data model.

## Commands (keep these working)

```
npm run dev            # API with reload
npm run build          # tsc to dist
npm run start          # node dist/server.js
npm run start:worker   # node dist/worker.js
npm run typecheck
npm run lint
npm test               # all tests
npm run test:unit
npm run test:int
npm run test:cov
npm run db:migrate     # prisma migrate dev
npm run db:deploy      # prisma migrate deploy
npm run db:generate
```

## Layout

Follow ARCHITECTURE.md section 3. Each module has `routes`, `controller`, `service`, `schemas` (zod), `types` and `__tests__`.

## Rules

### Layers
1. Routes call controllers. Controllers parse input with zod, call one service method, and shape the response. Controllers never touch Prisma.
2. Services hold business logic and own transactions (`prisma.$transaction`).
3. A module writes only to the tables it owns (table in ARCHITECTURE.md section 4). To change another module's data, call that module's service.
4. External services (Paystack, OpenAI, email, push, Supabase admin) are used only through interfaces in `src/providers`. Each has a real and a fake implementation.

### Money, points and inventory
5. Money is `BigInt` kobo. Never use floats or `number` for money in business logic. Convert to a plain integer number only at the API boundary through the shared helper.
6. Compute prices, commission and points on the server from the database. Never trust prices from the client.
7. Snapshot every rate (commissionBps, pointValueKobo) onto the booking at creation.
8. Reserve inventory with one atomic conditional `UPDATE ... RETURNING` (see ARCHITECTURE.md 5.2). Never read then write.
9. Booking status changes go through `transitionBooking()` only. Guard updates with the expected current status.
10. PointsLedger and LedgerEntry are append only. Update `Guest.pointsBalance` in the same transaction as the ledger row.
11. Webhooks: verify signature on the raw body, insert the event first (unique key), process in a job, return 200 fast. All processing is idempotent.
12. Every money, points, status or admin change writes an AuditLog entry where ARCHITECTURE.md says so.

### Errors and validation
13. Throw typed `AppError(code, httpStatus, details?)`. Use the codes in API.md. One error middleware formats the response `{ error: { code, message, details, requestId } }`.
14. Validate every body, query and param with zod. Reject unknown fields (`.strict()`).
15. Return error codes, never rely on message text. Never put secrets or stack traces in responses.

### Time and language
16. Store instants in UTC. Stay dates are calendar dates in Africa/Lagos. Use `clock.now()`, not `new Date()`, inside services so tests can control time.
17. Resolve language from `Accept-Language` or `?lang=` with fallback to `en`. Translatable text lives in translation tables.

### Security
18. Use `authenticate` then `requireRole` on every non-public route. Check ownership in the service (a partner touches only its own data).
19. Read roles from `app_metadata`, never `user_metadata`.
20. Never log secrets, tokens, full card or bank data. Use the redacting pino logger.
21. Every new table gets RLS enabled in its migration, with no policies.

### Code quality
22. No new dependency without a one-line reason in the PR description. Prefer what is already installed.
23. No `any`. No `// @ts-ignore` without a comment explaining why.
24. Keep functions small and named for what they do. No dead code, no commented-out code.
25. Migrations are forward-only. Never edit a migration that has been applied elsewhere. Raw SQL goes in a migration (see the end of schema.prisma).
26. Write tests with the feature (TESTING.md). Bug fix means a failing test first.

## Definition of done (every phase)

- `npm run typecheck`, `npm run lint` and `npm test` pass.
- Coverage thresholds in TESTING.md pass.
- New endpoints match API.md. If you had to change the contract, update API.md in the same change and say so in your report.
- New settings, env vars and jobs are documented in ARCHITECTURE.md.
- The phase's "Done when" checklist in PHASES.md is satisfied.
- Report: what you built, what you decided that was not in the docs, anything you could not finish, and any doc that needs a human decision.

## When something is unclear

Do not guess on money, points, auth or inventory behavior. Choose the safest option, write it down in your report under "Decisions needing review", and continue with other work. Placeholders for business values (bonus amount, cancellation tiers, response window) live in AppSetting and can be changed without code.

## Do not

- Do not add SMS or WhatsApp sending in v1.
- Do not add an external search engine in v1.
- Do not build outside-OTA channel manager sync in v1.
- Do not create separate services. One codebase, one API service, one worker service.
- Do not store full bank account numbers.
