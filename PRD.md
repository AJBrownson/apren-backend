# 7even Backend PRD (v1)

## 1. Product

7even is a Nigeria-first platform where guests find and book hotels and stays, reserve restaurant tables, and book local experiences. Partners (mostly hotels with no online presence) get a partner console that works as their booking calendar and PMS. 7even earns a commission on paid bookings and runs a points program that rewards repeat guests.

This document covers the backend only. The frontend is built separately and talks to the API described in API.md.

## 2. Users

| User | Needs |
|---|---|
| Guest | Search and filter by place and dates, see clear prices, book and pay, manage bookings, earn and spend points, use English or Pidgin |
| Partner owner | Register a business, list properties, set rooms, prices and availability, get requests, accept or decline, see earnings |
| Partner staff | Manage calendar and bookings for their business |
| Admin | Verify partners, review listings and Pidgin text, handle disputes and refunds, edit settings, see audit logs |

## 3. Goals

1. Guests can book and pay for a stay or experience, and reserve a table, end to end.
2. Zero double bookings and zero payment mismatches.
3. Hotels with no systems can run entirely from the partner console.
4. Every naira and every point is traceable through a ledger.
5. The whole product works in English and Naija Pidgin.

## 4. Scope

In v1: guest accounts, partner onboarding and admin verification, listings for stays, dining and experiences, inventory and calendars, search (filters, text, AI sentence search), bookings with instant and request modes, Paystack payments with split, refunds under one platform policy, points (signup bonus, earn, redeem, dining deposit), notifications (in-app, push, email), reviews, admin settings and audit log.

Out of v1: external OTA sync (Booking.com, Expedia), SMS and WhatsApp, multi-currency, per-listing cancellation policies, payouts other than Paystack subaccount settlement, external search engine, guest checkout without account, native apps (the installable web app is used).

## 5. Business rules

- Commission: 15% of the cash portion of a booking (setting `commissionBps`). 7even pays the Paystack fee out of its share.
- Points: 1 point is worth 1 naira (setting `pointValueKobo`, changeable, snapshotted per booking). The hotel absorbs the value of points redeemed against its booking.
- Points can pay for part or all of a stay or experience only if the listing has `acceptsPoints`, up to `maxPointsPercent` of the subtotal.
- Earning: a configurable percentage (default 2%) of cash paid, credited when the stay or experience completes.
- Signup bonus: points granted once per verified email.
- Dining: reservations are free in cash. A guest needs enough points for the listing's `reservationPointsCost`, held as a deposit. It is returned on attendance or timely cancellation, and forfeited on no-show or late cancellation.
- Booking modes: INSTANT (confirmed on payment) or REQUEST (partner must accept within `partnerResponseHours`, otherwise auto-decline and full refund).
- Cancellation: one platform-wide policy, stored in settings (see ARCHITECTURE.md 6.5).
- Sign up is required to book. Email must be verified before booking.
- Partner must be VERIFIED and have a Paystack subaccount before any paid listing can be APPROVED.

## 6. Functional requirements

IDs are used in tests and PHASES.md.

### Accounts and access
- AC-1 Guest bootstrap creates a guest profile after Supabase sign up.
- AC-2 Partner registration creates a Partner and owner login with PENDING_REVIEW status.
- AC-3 Role claims are set server-side. Role guards protect every route.
- AC-4 Signup bonus is granted once, only after email verification.
- AC-5 Partner owners can invite staff with roles OWNER, MANAGER, FRONT_DESK.

### Partners and admin
- PA-1 Admin lists pending partners, approves or rejects with a reason.
- PA-2 On approval, create a Paystack subaccount from verified bank details (resolve account name first).
- PA-3 Admin reviews listings (approve, reject with reason, suspend) and edits English and Pidgin text.
- PA-4 Every admin action writes an AuditLog entry.
- PA-5 Admin edits runtime settings with validation.

### Listings
- LS-1 Partners create and edit listings in DRAFT, add images, and submit for review.
- LS-2 Listings have English text (required) and Pidgin text (optional, machine-drafted then reviewed).
- LS-3 Vertical details: stays (check-in times, property type), dining (cuisine, price range, max party, points cost), experiences (category, duration, meeting point).
- LS-4 Only APPROVED listings from VERIFIED partners appear publicly.
- LS-5 Locations (state and city) come from a maintained list for Nigeria.

### Inventory
- IN-1 Room types with units and base price; per-date overrides for units, price and closed.
- IN-2 Bulk calendar update for a date range.
- IN-3 Dining slots with cover capacity. Experience sessions with seat capacity and price.
- IN-4 Inventory rows for 365 days ahead are maintained automatically.

### Search
- SE-1 Filter by state, city, vertical, dates, guests, rooms, price range, amenities.
- SE-2 Text search across English and Pidgin with typo tolerance.
- SE-3 Only available inventory is returned for the requested dates.
- SE-4 AI search turns a sentence (English or Pidgin) into validated filters and returns results and the parsed filters.
- SE-5 Sort by relevance, price, rating. Cursor pagination.

### Bookings
- BK-1 Quote endpoint returns subtotal, points applied, cash due, commission is not shown to guests.
- BK-2 Create booking reserves inventory atomically and holds points.
- BK-3 Concurrent bookings for the last unit never oversell.
- BK-4 Instant and request modes follow the state machine in ARCHITECTURE.md.
- BK-5 Unpaid holds expire and release inventory and points.
- BK-6 Partner can accept or decline requests, cancel, and mark no-show (dining).
- BK-7 Guest can cancel under the platform policy and see the refund amount before confirming.
- BK-8 Bookings complete automatically after the stay or session.

### Payments
- PY-1 Initialize Paystack payment with subaccount split and per-transaction commission.
- PY-2 Webhook verifies signature, stores events once, processes idempotently.
- PY-3 Amount, currency and reference are checked before confirming.
- PY-4 Late payment on expired hold is refunded automatically.
- PY-5 Refunds run through Paystack and are tracked until processed.
- PY-6 Every money event writes balanced ledger entries.
- PY-7 Reconciliation job catches missed webhooks.

### Points
- PT-1 Balance, history, and rules are visible to the guest.
- PT-2 Points applied to a booking are held and released if the booking fails.
- PT-3 Earn on completion using the snapshotted rates.
- PT-4 Dining deposit hold, return and forfeit.
- PT-5 Admin can adjust points with a reason (audited).
- PT-6 Balance can never go negative.

### Notifications
- NT-1 In-app list with read state.
- NT-2 Push subscription management and delivery.
- NT-3 Email delivery in English or Pidgin per user locale.

### Reviews
- RV-1 A guest can review a completed booking once.
- RV-2 Listing rating aggregates update.

### Partner console (PMS) API
- PM-1 Calendar view of inventory and bookings for a date range.
- PM-2 Booking list with filters, accept, decline, check-in and no-show actions.
- PM-3 Earnings summary (gross, commission, net) by period.
- PM-4 Manual booking entry by staff (walk-in or phone) that blocks inventory without payment.

## 7. Non-functional requirements

- Correctness first: money, points and inventory changes happen in database transactions with tests.
- p95 under 400 ms for search and booking reads at hundreds of listings.
- Handles bursts of webhooks and retries without duplicate effects.
- All timestamps stored UTC. Stay dates are calendar dates in Africa/Lagos.
- Logs and errors are traceable by request id.
- Test coverage thresholds in TESTING.md are enforced in CI.

## 8. Success measures (first months)

- Zero oversold units and zero unmatched payments (reconciled weekly).
- Share of paid bookings confirmed without manual admin help.
- Partner response time on request-mode bookings.
- Share of guests who return and redeem points.

## 9. Open items (placeholders the owner can change in settings)

1. Signup bonus amount and earn rate.
2. Partner response window.
3. Cancellation tiers.
4. Whether dining deposits return on attendance (default yes).
5. Per-listing points cap default (20%).
