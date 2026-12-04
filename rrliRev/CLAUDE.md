# RouteX (`rrliRev`): Claude & AI Assistant Quick Reference

> All development, code changes, and tests happen in `rrliRev/`. Read [`AGENTS.md`](./AGENTS.md) and the [knowledge base](./docs/knowledge-base/) for full context. The code is the source of truth; [`archive/`](./archive/README.md) is history only.

---

## Commands

Run from `rrliRev/`:

```powershell
npm test             # 443 tests in 56 files; all must pass
npm run typecheck    # tsc --noEmit; must exit 0
npm run build        # Next.js production build (Turbopack)
npm run dev          # http://localhost:3000
```

There is no ESLint configuration. **Never run `npm run db:refresh`** unless `.env.local` points at a local or disposable Supabase project: it deletes delivery and finance data.

---

## Critical Invariants

1. **Terminology:** Revenue (never "rate" or "sales"), Expenses, Net Profit, Profit Margin, Locations with numeric drop-off counts (no individual stop records), "Requests" for backdating requests.
2. **Deliveries:** one delivery = one trip. Importing an unregistered plate auto-registers the truck.
3. **Crew:** unique `employeeCode`; display `Name [Employee ID] · Role`; exactly 1 driver + 1–2 helpers; drivers may be helpers; no duplicate person within one delivery. Same-day assignments across deliveries are allowed. Rates are entered manually. An employee assigned to any delivery cannot be deleted; deactivate them instead, so trip history keeps its crew.
4. **Expenses:** eight fields, each known, `unknown`, or `not_applicable`. Subcontracted trucks store their single total in `otherExpenses`.
5. **Financial integrity:** never silently zero an unknown expense. Unknown → total `null` → delivery `incomplete` → excluded from all totals (incomplete includes missing POD). Cancelled deliveries count with their recorded amounts (revenue may be ₱0) and need no POD.
6. **Company finance** (`/finance`): single-amount Incoming/Outgoing entries. No finance import. The dashboard adds Incoming entries to revenue and Outgoing entries to expenses.
7. **Recording windows:** deliveries 3 Philippine working days (`deliveries:edit`), finance 2 working days (`finance:manage`). Nothing before 2024-01-01. Older dates need an Admin-approved backdating request. View-only roles cannot see or call the request APIs.
8. **Truck profitability** uses only that truck's finalized trips; never company finance entries.
9. **Styling:** global stylesheets only (`src/app/globals.css` + `src/styles/*.css`, imported in `src/app/layout.tsx`). No CSS Modules. No button shadows.
10. **Layout shell:** `(workspace)/layout.tsx` alone provides `<OperationalSidebar />` and `.app-shell`. Pages render `<OperationalTopbar />` and `<div className="content-wrap">`.
11. **Git:** **DO NOT RUN `git commit`, `git push`, or deploy without explicit user authorization.**

---

## Preview-Mode Sign-In

Only when Supabase is not configured and `NODE_ENV` is not `production`. To force preview mode while `.env.local` has Supabase values:

```bash
NEXT_PUBLIC_SUPABASE_URL= NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY= SUPABASE_SERVICE_ROLE_KEY= npx next dev -p 3100
```

| Username | Password | Role |
| :--- | :--- | :--- |
| `admin` | `admin` | Admin (full access) |
| `operations` | `operations` | Operations (deliveries, trucks, crew, PODs, import; view-only finance) |
| `finance` | `finance` | Finance (manages `/finance`; view-only elsewhere) |
| `hr` | `humanresources` | View-only |
| `secretary` | `secretary` | View-only |
| `customerrep` | `customerrep` | View-only |
