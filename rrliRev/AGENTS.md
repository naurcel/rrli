# RouteX: AI Agent & Developer Operating Manual

> **For all AI agents and developers.** Read this before writing, modifying, or testing code in `rrliRev/`. The code is the source of truth; the [knowledge base](./docs/knowledge-base/) documents it in detail. Last verified against code: 2026-12-03.

---

## 1. Project and Working Directory

RouteX is the internal delivery operations, POD document, truck profitability, and company finance system for Redeemed Route Logistics Inc. (RRLI).

- All application code, tests, and current documentation live in `rrliRev/`. The parent folder only holds a pointer README; do not create parallel directories there.
- Run every command from `rrliRev/`:
  ```powershell
  npm test
  npm run typecheck
  npm run build
  npm run dev
  ```
- **Never run `npm run db:refresh` against a real project.** It deletes deliveries, drop-offs, documents, and finance rows in whatever Supabase project `.env.local` points to.

## 2. Verification Gates

Before considering a change done, all three must pass:

1. `npm test`: Node's built-in runner (`node --test --experimental-strip-types`). 422 tests in 35 suites currently pass, none skipped. New `*.test.ts` files must be added to the explicit list in `package.json`.
2. `npm run typecheck`: `tsc --noEmit` exits 0.
3. `npm run build`: the Next.js (Turbopack) production build succeeds (47 routes).

There is no ESLint configuration, so there is no lint gate.

## 3. Business Rules (summary; full rules in [06](./docs/knowledge-base/06-business-rules.md))

### A. Terminology
- **Revenue** (never "rate", "billing", or "sales"); **Expenses**; **Net Profit**; **Profit Margin** (`Net Profit ÷ Revenue × 100`).
- **Locations** with a numeric **drop-off count**; total drop-offs are derived (Σ `max(1, dropoffCount)`). No individual stop records.
- **POD Attached** / **Missing POD** (never "Verified" / "Pending Verification").
- **Requests** for backdating requests (never "Tickets" in the UI).

### B. Deliveries, Trucks, and Crew
- One delivery = one trip with one or more locations.
- Importing an unregistered plate registers the truck automatically; the import is not blocked.
- **Expenses** are eight fields (diesel, tolls, entry fees, driver daily rate and allowance, helper daily rate and allowance, other). Each is known, `unknown`, or `not_applicable`.
- **Subcontracted trucks** record their single subcontracted total in `otherExpenses`; the same formulas apply.
- **Crew:** a unique `employeeCode` per person, shown as `Name [Employee ID] · Role`.
  - Exactly 1 driver and 1–2 helpers; drivers may also serve as helpers.
  - The same person cannot hold two roles on one delivery.
  - Assigning the same person to deliveries on the same day is allowed (no conflict check in the UI).
  - Daily rates and allowances are entered manually.
  - Deleting an employee keeps historical attribution.

### C. Financial Integrity
- **Never silently zero an unknown expense.** An `unknown` expense makes the total `null` and the delivery `incomplete`.
- Incomplete deliveries (including missing POD) are excluded from revenue, expense, and profit totals (`isDeliveryFinanciallyComplete`).
- `not_applicable` counts as 0 and does not block finalization.
- There is no "Finalize" button: resolving all unknowns finalizes the delivery automatically.
- Truck profitability uses only that truck's finalized trips and never includes company finance entries. Unfinalized revenue is shown separately as "+ ₱X pending".
- Dashboard: Revenue = complete delivery revenue + Incoming finance entries; Expenses = complete delivery expenses + Outgoing finance entries ([12](./docs/knowledge-base/12-reporting-and-calculations.md)).
- **Company finance** (`/finance`): each entry is a single amount with a date, a direction (Incoming/Outgoing), and an optional note. There is no finance spreadsheet import.

### D. Recording Windows and Roles
- Nothing may be dated before `2024-01-01`.
- Deliveries: 3 Philippine working days (`deliveries:edit`). Finance: 2 working days (`finance:manage`). Older dates need an Admin-approved backdating request (`/api/deliveries/backdating-tickets`, `/api/finance/backdating-tickets`). View-only roles get `403` from both.
- Delivery edits and deletes send `expectedVersion`; a stale version returns `409 VERSION_CONFLICT`.
- Roles: `admin`, `operations`, `finance`, `hr`, `secretary`, `customer_representative`, plus a single Superadmin. The exact permission matrix is in [07](./docs/knowledge-base/07-user-roles-and-permissions.md). Do not restate it from memory.

### E. Pagination
- Tables use `<TablePagination />` (`src/components/table-pagination.tsx`) with 10 rows per page.
- The dashboard's recent-deliveries list is not paginated. It shows 5, 8, or 12 rows depending on the dashboard layout.

## 4. Architecture and Frontend Conventions

### A. Dual-Mode Storage
1. **Preview mode** (Supabase not configured):
   - Data comes from `small-mock-database.ts`, in-memory stores, `localStorage`, and `.routex-runtime/`.
   - Changes are broadcast with window events such as `BROWSER_PREVIEW_DELIVERIES_CHANGED` and `ROUTEX_COMPANY_EXPENSES_CHANGED`.
   - Sign-in uses local accounts, and only when `NODE_ENV` is not production.
   - **Do not break this mode.** New server features need a preview fallback.
2. **Supabase mode** (URL and publishable key set): Postgres with RLS, the private Storage bucket `delivery-documents`, and Supabase Auth.

### B. Styling
- Global stylesheets only: `src/app/globals.css`, then `src/styles/*.css`, imported once in `src/app/layout.tsx`.
- Never use CSS Modules (`*.module.css`).
- Buttons have no box-shadows.
- Style both light and dark themes (`html[data-theme="dark"]`).
- Design references: [`docs/design/`](./docs/design/README.md).

### C. Layout Shell
- `src/app/(workspace)/layout.tsx` is the only provider of `<OperationalSidebar />` and `.app-shell`. Pages render `<OperationalTopbar />` and `<div className="content-wrap">`.
- Delivery details live on their own page, `/deliveries/[id]`, with `<DeliveryNavigator />`.

## 5. Guardrails

- Read the existing code and tests before changing anything. Preserve working features and keep changes minimal.
- Do not invent business rules; check the code and the [knowledge base](./docs/knowledge-base/).
- Files in [`archive/`](./archive/README.md) are historical and not authoritative.
- **Never run `git commit`, `git push`, or deploy without explicit user authorization.**

## 6. Knowledge Base

| Page | Topic |
| :--- | :--- |
| [01](./docs/knowledge-base/01-project-overview.md) | Project overview |
| [02](./docs/knowledge-base/02-system-architecture.md) | Architecture, dual mode, data flow |
| [03](./docs/knowledge-base/03-technology-stack.md) | Stack, versions, directory map |
| [04](./docs/knowledge-base/04-system-modules.md) | Modules and routes |
| [05](./docs/knowledge-base/05-database-documentation.md) | Database schema, migrations, RLS |
| [06](./docs/knowledge-base/06-business-rules.md) | Business rules |
| [07](./docs/knowledge-base/07-user-roles-and-permissions.md) | Roles and permissions |
| [08](./docs/knowledge-base/08-authentication-and-security.md) | Authentication and security |
| [09](./docs/knowledge-base/09-ui-ux-guidelines.md) | UI guidelines |
| [10](./docs/knowledge-base/10-api-and-server-logic.md) | API catalog |
| [11](./docs/knowledge-base/11-file-management.md) | Files and documents |
| [12](./docs/knowledge-base/12-reporting-and-calculations.md) | Reports and calculations |
| [13](./docs/knowledge-base/13-testing-and-quality-assurance.md) | Testing |
| [14](./docs/knowledge-base/14-deployment-and-maintenance.md) | Setup, deployment, maintenance |

## 7. Preview-Mode Sign-In

Only when Supabase is not configured and `NODE_ENV` is not `production` (see [14 §5](./docs/knowledge-base/14-deployment-and-maintenance.md)):

| Username | Password | Role |
| :--- | :--- | :--- |
| `admin` | `admin` | Admin |
| `operations` | `operations` | Operations |
| `finance` | `finance` | Finance |
| `hr` | `humanresources` | HR |
| `secretary` | `secretary` | Secretary |
| `customerrep` | `customerrep` | Customer Representative |

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
