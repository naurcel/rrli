# Small Mock Database

> **Last verified against code:** 2026-12-03 (counts produced by loading the fixture)

RouteX ships a small, deterministic, fictional dataset for local development, tests, and database-free preview mode. It lives in `src/features/deliveries/small-mock-database.ts` and is validated by `validateSmallMockDatabase()` and `small-mock-database.test.ts`.

## How It Is Used

- **Preview mode** (Supabase not configured): Route Handlers read the fixture through `src/features/deliveries/small-mock-repository.ts`. Changes made in the app live in server memory and the browser's `localStorage`. They are per-browser and not durable.
- **Tests:** unit tests load the fixture directly; no network access is needed.
- **Optional database seeding:** `npm run seed:small-mock` writes the fixture into a Supabase database (see below).

The preview finance store starts with only the first company finance entry outside the test runner (`company-expense-repository.ts`); tests use all 17.

## Contents

| Record type | Count | Notes |
| --- | ---: | --- |
| Clients | 3 | Landers; Manila Comisario Central Inc. (MCCI); Vanguard |
| Trucks | 7 | 6 owned (two 6-wheelers, one 10-wheeler, three 4-wheelers) and 1 subcontracted 4-wheeler |
| Drivers / Helpers | 2 / 2 | Fictional |
| Deliveries | 20 | Landers 7, MCCI 7, Vanguard 6; 18 owned, 2 subcontracted |
| Locations (drop-off rows) | 23 | Each stores a numeric drop-off count |
| POD documents | 23 | Fictional filenames (`SAMPLE-NOT-SIGNED`) |
| Company finance entries | 17 | 15 Outgoing, 2 Incoming |

Period: `SMALL_MOCK_PERIOD` = 2026-10-27 to 2026-11-16 (deliveries fall between 2026-10-27 and 2026-11-14). Three deliveries are incomplete and are excluded from financial totals.

## Delivery Scenarios

| Date | Client | Truck | Locations | Scenario |
| --- | --- | --- | ---: | --- |
| 2026-10-27 | Landers | Owned | 1 | Dry & cold replenishment, Laguna hub → Landers Balintawak |
| 2026-10-27 | Vanguard | Owned | 1 | Hardware replenishment → Wilcon Depot Kawit |
| 2026-10-28 | Landers | Owned | 2 | Ambient distribution, Santa Rosa DC → Alabang and Vermosa |
| 2026-10-28 | Landers | Owned | 1 | Chilled urban delivery with a compact truck → Arcovia |
| 2026-10-28 | MCCI | Owned | 1 | Chilled commissary → Kuya J SM North EDSA |
| 2026-10-29 | MCCI | Subcontracted | 1 | Trucker Rate schedule; entry fee not applicable. **Incomplete:** missing POD |
| 2026-10-29 | Landers | Owned | 1 | Temperature-controlled → Landers Otis |
| 2026-10-30 | MCCI | Owned | 2 | Two restaurant stops, high tolls, tight margin |
| 2026-10-30 | Vanguard | Owned | 1 | Retail → S&R Nuvali |
| 2026-10-31 | Vanguard | Owned | 1 | Arterial roads, confirmed zero toll |
| 2026-10-31 | Landers | Owned | 1 | Express cold → Landers Uptown BGC |
| 2026-10-31 | MCCI | Subcontracted | 1 | Dry seasoning → Popeyes Robinsons Galleria |
| 2026-11-01 | MCCI | Owned | 1 | Frozen commissary, complete financials |
| 2026-11-01 | Vanguard | Owned | 1 | Frozen wholesale, finalized |
| 2026-11-02 | Vanguard | Owned | 2 | **Incomplete:** toll receipt pending (unknown toll) |
| 2026-11-05 | Landers | Owned | 1 | Frozen replenishment → Landers Fairview |
| 2026-11-08 | MCCI | Owned | 1 | Chilled → Kuya J Greenbelt |
| 2026-11-10 | Vanguard | Owned | 1 | Commercial supply → Wilcon Depot IT Hub |
| 2026-11-12 | Landers | Owned | 1 | **Incomplete:** toll marked confirmed without an amount |
| 2026-11-14 | MCCI | Owned | 1 | Bulk frozen → Popeyes Eastwood / Ortigas |

## Seeding a Supabase Database

1. Apply the current migrations to a **local or disposable** database (`supabase db reset` locally; see [14 — Deployment](./knowledge-base/14-deployment-and-maintenance.md) §3).
2. In `.env.local` set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`.
3. Run `npm run seed:small-mock`. For a hosted disposable project also set `ROUTEX_SEED_ENV=test`. The script refuses non-local targets without it and always refuses `NODE_ENV=production`.

The seed upserts fixture rows with deterministic IDs. It does not delete existing data, and running it again produces the same records.

> [!WARNING]
> **Known issue (unverified at runtime):** after inserting, the seed script calls the RPC `delivery_profitability_summary`. That function is defined only in `supabase/migrations_archive/20261102000000_financial_integrity.sql`, not in the current `supabase/migrations/`, so the final verification step is expected to fail on a database built from the current migrations. The script has not been run against a current-schema database during this review.

Do not confuse this script with `npm run db:refresh`, which **deletes** delivery and finance rows in the configured Supabase project before re-inserting data (see [14](./knowledge-base/14-deployment-and-maintenance.md) §3).

## Preview-Mode Limits

- Data created in the browser belongs to that browser profile; clearing site data removes it.
- Server-side preview state (in-memory stores, `.routex-runtime/`) resets when the dev server restarts, except files written to `.routex-runtime/` and `data/`.
- Preview mode is for development and demonstrations, not operational data.
