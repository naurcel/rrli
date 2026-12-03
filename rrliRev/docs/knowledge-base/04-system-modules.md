# Knowledge Base: 04 — System Modules

> **Last verified against code:** 2026-12-03

---

## Module Map

| Module | Route(s) | Required permission (route policy) |
| :--- | :--- | :--- |
| Dashboard | `/dashboard` | `dashboard:view` |
| Delivery ledger | `/deliveries` | `deliveries:view` |
| Delivery details | `/deliveries/[id]` | `deliveries:view` |
| Record / edit delivery | `/deliveries/new`, `/deliveries/[id]/edit` | `deliveries:create` (new); edits are authorized by `PATCH /api/deliveries` (`deliveries:edit`) |
| Delivery import | `/deliveries/import` | `imports:upload` |
| Trucks, crew & profitability | `/truck-profitability`, `/truck-profitability/[plate]`; `/drivers` redirects to `/truck-profitability` | `profitability:view` |
| Company finance | `/finance` | `finance:view` |
| POD documents | `/pod-documents` | `pod:view` |
| Reports | `/reports` | `reports:view` |
| Settings | `/settings` | `settings:view` |
| User management | `/user-management`; `/permissions` redirects to `/user-management#permissions` | `users:manage` |
| First-login setup | `/initial-setup` | signed in |

---

## 1. Dashboard (`/dashboard`)

- **Summary cards:** Revenue, Expenses, Profit, and Top Client for the active global date range. They are display-only (not links).
  - Revenue = revenue of financially complete deliveries + **Incoming** company finance entries.
  - Expenses = trip expenses of financially complete deliveries + **Outgoing** company finance entries.
  - Profit = Revenue − Expenses; margin = Profit ÷ Revenue.
  - See [12 — Reporting & Calculations](./12-reporting-and-calculations.md) for exact rules.
- **Revenue over time** chart (`DashboardFinancialChart`).
- **Attention Needed** list of incomplete deliveries and their issues (missing POD, pending expenses, missing delivery rate, no driver).
- **Recent Deliveries:** the most recent trips (5, 8, or 12 rows depending on the dashboard layout), no pagination.
- **Header actions** (by role): Admin/Superadmin get **Manage permissions** (opens User Management on the Permissions tab) and **Add user**; Operations get **Import** and **Record delivery**; Finance gets **Record transaction**.
- **Top Trucks** ranking.

## 2. Delivery Ledger (`/deliveries`)

- 10 rows per page (`<TablePagination />`), search, sort, client and truck filters, global date range.
- Status filter: **All**, **Completed**, **Incomplete**, **Cancelled**.
- Rows open `/deliveries/[id]`, keeping filters, search, and sort in the return URL.
- **Requests** button (users who can edit deliveries) opens the delivery backdating requests modal, with a pending-count badge.
- Deleting a delivery is limited to Admin/Superadmin and requires the record version (see [10 — API](./10-api-and-server-logic.md)).
- Honors an active Archive Machine snapshot.

## 3. Delivery Details (`/deliveries/[id]`)

- `<DeliveryNavigator />` with Previous/Next and nearby deliveries, preserving ledger filters.
- Locations with name, address, and numeric drop-off count; total drop-offs = sum of counts.
- Truck, ownership, driver and helpers.
- Financial breakdown:
  - **Owned trucks:** diesel, tolls, store entry fees, driver/helper daily rates and allowances, other expenses, and a general notes field.
  - **Subcontracted trucks:** a single total subcontracted expense.
- Location-level POD documents and delivery-level supporting documents.

## 4. Record / Edit Delivery (`/deliveries/new`, `/deliveries/[id]/edit`)

The edit route renders the same form with `editDeliveryId`.

- Client selection, with on-the-fly client creation.
- Locations builder: name, address, numeric drop-offs per location.
- Crew: exactly 1 driver and 1–2 helpers; drivers may be picked as helpers; the same person cannot fill two roles on one delivery. Assigning the same person to other deliveries on the same day is allowed.
- Expense form:
  - **Owned:** the fixed expense fields (diesel, toll gates, driver daily rate and allowance, helper daily rate and allowance, other expenses), with per-location entry fees. Driver rate and allowance are required. Each field can be marked confirmed, not applicable, or unknown.
  - **Subcontracted:** one "Total Subcontracted Expense" amount (stored in `otherExpenses`). Crew rates are not entered.
- **Waybill:** required for owned trucks. For subcontracted trucks a missing waybill is replaced with a provisional `WB-SUBCON-XXXXXXXX` number.
- **Date window:** non-admin users recording or editing outside the rolling 3-working-day window get **Send Request** instead of Save. See [06 — Business Rules](./06-business-rules.md).

## 5. Delivery Import (`/deliveries/import`)

A 4-step wizard: upload, review, confirm, results.

- Reads CSV or XLSX, including the company's Daily Trip Report workbook (`parseDailyTripReportWorkbook`).
- Plate-cell highlight: **yellow** = Owned, **blue** = Subcontracted. Unhighlighted plates of unknown trucks are flagged for confirmation; registered trucks keep their ownership.
- Temperature classification: Freezer (−25 °C to −15 °C), Chilled (0 °C to 8 °C), Dry (15 °C to 25 °C), otherwise Unknown (flagged).
- Unknown plates, drivers, helpers, and clients are created automatically on commit, reusing existing normalized records.
- `2ND TRIP` / `SECOND TRIP` markers get distinct `tripNumber`s.
- Duplicate detection by waybill, and for missing waybills by trip fingerprint. Duplicates are skipped by **Auto-Fill Missing Waybills**.
- A committed import batch can be rolled back by its waybill numbers (`POST /api/deliveries/import/undo`, undo modal on the results step).
- Sample file: `public/samples/routex-deliveries-import-clean.csv`.

## 6. Trucks, Crew & Profitability (`/truck-profitability`, `/truck-profitability/[plate]`)

- Sections: **Owned Trucks** (grid or list), **Subcontracted Trucks**, and **Crew** (drivers and helpers, add, edit, deactivate, delete). Each table shows 10 per page.
- Truck profitability counts only finalized trips of that plate (plus cancelled trips whose amounts are all known); company finance entries are never allocated to trucks. Revenue of unfinalized trips is shown separately as a "+ ₱X pending" indicator.
- Truck detail page: specifications, photo, storage classification, trip history (10 per page).
- Truck deletion: Admin/Superadmin only. Crew deletion: anyone with `profitability:manage` (Admin, Operations).

## 7. Company Finance (`/finance`)

- Entries are either **Incoming** (category "Company Income") or **Outgoing** (category "Company Expenses"): one amount, date, description, and optional notes. There is no pending state.
- Summary cards for incoming, outgoing, and net activity; type filter; 10 per page.
- Recording/editing needs `finance:manage` (Admin, Finance). Deleting needs `finance:delete` (Admin by default).
- **Requests** button (users with `finance:manage`) opens the finance backdating requests modal. Non-admin users are limited to a rolling 1-working-day window.
- There is no finance spreadsheet import; it was removed.

## 8. POD Documents (`/pod-documents`)

- Every location of every delivery with its POD state: **POD Attached** or **Missing POD**.
- Search, date range, 10 per page, inline viewer and download, upload for users who can edit deliveries.
- Preview mode generates SVG POD receipts; Supabase mode serves signed URLs from the `delivery-documents` bucket.

## 9. Reports (`/reports`)

- Built-in templates: Standard Revenue Report, Standard Expense Report, Standard Profitability Report, Standard Activity Report, Delivery Trip Ledger, Daily Trip Report (`BUILTIN_REPORT_TEMPLATES`).
- The Daily Trip Report uses a single date instead of the global date range.
- 10 rows per page, print layout, and export for users with `reports:export`.
- Only the six built-in reports exist. Users cannot create, edit, or delete report templates.

## 10. Settings (`/settings`)

Tabs:

- **Account:** profile photo, username, contact details.
- **Appearance:** theme and design preferences.
- **Security:** password, security question, backup key. The backup key card shows a status badge: **Active · Not used** (with the generated date, and the date the previous key was used if any), **Used** (the key was spent on a recovery and no longer works), or **Not set up**.
- **Data Export:** Admin, Operations, Finance, or anyone with `reports:export`; see [12](./12-reporting-and-calculations.md).
- **About:** RouteX version 1.0.

Admins also have a **clear data** action (`POST /api/admin/clear-data`).

## 11. User Management (`/user-management`)

Tabs:

- **Users:** create accounts, assign roles and departments, activate or deactivate, reset credentials, permanent delete.
- **Permissions:** the Discord-style manager (`DiscordPermissionsManager`) for roles, custom roles, departments, and per-user grants or restrictions.
- **Audit:** the audit log, 10 per page.

`/permissions` redirects to the Permissions tab.

## 12. First-Login Setup (`/initial-setup`)

Users created with a temporary password, or without a security question, are redirected here by the workspace shell. The setup wizard (`src/app/initial-setup/initial-setup-solo-wizard.tsx`) walks them through a compliant new password, a security question, and an emergency backup key before they can use the workspace.
