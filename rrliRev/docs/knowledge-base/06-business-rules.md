# Knowledge Base: 06 — Business Rules & Financial Integrity

> **Last verified against code:** 2026-12-03
> Main sources: `src/features/deliveries/delivery-domain.ts`, `driver-registry.ts`, `delivery-recording-policy.ts`, `philippine-calendar.ts`, `truck-classification.ts`, `delivery-import-parser.ts`, `src/features/finance/*`, `src/app/(workspace)/dashboard/page.tsx`.

---

## 1. Terminology

| Use | Instead of |
| :--- | :--- |
| **Revenue** (formal: Delivery Revenue) | rate, billing, sales, gross revenue |
| **Expenses** (formal: Trip Expenses) | operational costs, fleet overhead |
| **Locations** and **Stops / Drop-offs** (numeric count per location) | waypoints, stop records |
| **Net Profit**, **Profit Margin** | net income, markup |
| **POD Attached** / **Missing POD** | Verified / Pending Verification |
| **Requests** (backdating requests) | Tickets |

Internal identifiers still use older names (`deliveryRate`, `netIncome`, `backdating-tickets`); user-facing text should use the terms above.

## 2. Deliveries

1. **One delivery = one trip.** Revenue and expenses belong to the trip and are never multiplied by location.
2. **Identification:**
   - Owned trucks need a waybill number and truck.
   - Subcontracted trucks need only the truck; a missing waybill becomes a provisional `WB-SUBCON-XXXXXXXX` (`POST /api/deliveries`).
3. **Progressive entry:** client, crew, origin, locations, revenue, and expenses may be filled in later. The database allows `client_id`, `waybill_number`, and `origin` to be null and `delivery_rate` to be 0.
4. **Locations:** each location stores a name, an address/area, and a numeric `dropoffCount` (minimum 1). Total drop-offs = Σ `dropoffCount` (`getTripTotalDropoffs`). No individual stop records are created.
5. **Additional charges are revenue** (RRLI decision, 2026-12-04). `delivery_rate` stores the delivery's total revenue (base rate + additional charges), so every revenue, net income and margin calculation includes them; `additional_charges` records how much of that total is additional charges so forms can show the two apart.
6. **Cancelled deliveries** (`deliveryStatus = "cancelled"`) are never flagged incomplete and stay visible as records (All and Cancelled filters, Trip Ledger), and they **count in every financial calculation and total** with their recorded revenue (which may be ₱0) and expenses. They need no POD, but an unknown amount still keeps them out until resolved. This is the owner's 2026-12-04 decision and replaces SRS v2.1 Clarifications 3 and 6. Trip counts include them too, and every counted-trips figure says how many are cancelled (for example "12 trips (1 cancelled)"). Anyone with `deliveries:edit` may cancel or restore a delivery; cancelling is a status change, not deletion.

## 3. Trucks

1. Deliveries are matched to trucks by normalized plate number (trimmed, case-insensitive).
   - **Plate format** (RRLI decision, 2026-12-04): Philippine plates, three letters and four numbers, written `ABC 1234` (`plate-number.ts`). Input such as `abc1234` or `ABC-1234` is normalized to `ABC 1234`. The format is required when a truck is added, renamed, or registered from a delivery or an import; plates registered before the rule keep working.
2. Importing an unknown plate registers the truck automatically with whatever data the sheet provides; the import is not blocked.
3. **Ownership on import:** plate cell highlighted **yellow** = Owned, **blue** = Subcontracted; an ownership label or owned-truck expense columns also decide it. With no evidence, an unknown plate defaults to **Subcontracted** (SRS v2.1 FR-016). Registered trucks keep their ownership. A subcontracted row with no waybill gets a provisional `WB-SUBCON-…` waybill (FR-002).
4. **Blank cells on import are unknown, never zero or "not applicable":** any blank expense or entry-fee cell (or a blank subcontractor total) makes that amount `unknown`, so the delivery is incomplete until it is filled in. Entry fees may be given per Location or once per trip. A cell holding only "-" means nothing was charged and reads as ₱0, not unknown. On a second trip, the costs covered by a merged "2ND TRIP" note (toll gate, other expenses, entry fees) are ₱0. Daily trip report sheets are read with or without a WAYBILL column; DRIVER and HELPER name columns are read when present, and crew pay is found under the DRIVER and HELPER group headers (ALLOWANCE, DAILY RATE). A helper cell naming two people (one per line, or separated by "/" or "&") fills the first and second helper; the helper pay columns are the total for both. Crew pay, both helpers, diesel and tolls can be edited in the import review before saving.
5. **Imported deliveries carry no POD files:** every imported Location is recorded with `podSubmitted = false` and is flagged as missing its POD until a file is uploaded; the delivery stays incomplete and out of totals until then.
6. **Storage classification** (`TRUCK_TEMPERATURE_THRESHOLDS`): Freezer −25 °C to −15 °C, Chilled 0 °C to 8 °C, Dry 15 °C to 25 °C. Keywords (`freezer`, `chilled`, `dry`, `ambient`) are accepted. Anything else is **Unknown** and flagged. Registered trucks keep their classification.

## 4. Crew

1. Every driver and helper has a unique employee code (`employeeCode`, e.g. `DRV-01`, `HLP-01`). Dropdowns show `Name [Employee ID] · Role`.
2. Drivers may be selected as helpers.
3. **Per delivery** (`validateDeliveryCrewAssignment`, enforced by the API): exactly 1 driver, 1–2 helpers, and no person in two roles on the same delivery. The second helper is stored in `deliveries.helper2_id`; helper pay is stored as one combined amount for both helpers. In the app, two helpers are shown as `First, Second`.
4. **Same day:** one person may be assigned to several deliveries on the same date (multi-trip days). There is no same-date conflict warning. (`checkCrewDateAvailability` still exists in `driver-registry.ts` but is not called by the application.)
5. Daily rates and allowances are typed in manually; nothing is computed automatically.
6. Deleting an employee removes them from the roster and dropdowns. Delivery records keep the stored crew names.

## 5. Expenses

### A. Expense fields

Every delivery has the same eight expense fields (`EXPENSE_KEYS`): `dieselExpenses`, `tollGateExpenses`, `entryFees`, `driverAllowance`, `driverDailyRate`, `helperAllowance`, `helperDailyRate`, `otherExpenses`. Each has a status: `confirmed`, `not_applicable`, or `unknown`.

- **Owned trucks:** the form shows diesel, tolls, crew rates and allowances, other expenses, and per-location entry fees, plus one general notes field. Driver daily rate and allowance are required. (There are no free-form "description + amount" rows.)
- **Subcontracted trucks:** the form shows one **Total Subcontracted Expense**, stored in `otherExpenses`; crew rates are not entered and count as not applicable.
- **Entry fees** are summed from the locations' fees. If any location fee is `unknown`, `entryFees` is unknown.

### B. Unknown is never zero

- `calculateTripExpenseTotal` returns `null` (not 0) when any field is `unknown`, or `confirmed` without a valid non-negative amount. `not_applicable` fields count as 0.
- A null total gives null Net Profit and Margin.
- `financialState` is `finalized` only when the total is known and there are no integrity issues; otherwise `incomplete`. There is no separate "Finalize" button. Editing a delivery to resolve the unknowns finalizes it automatically.
- There are no exceptions: a pending **diesel** amount makes the delivery incomplete like any other unknown amount.

## 6. Completeness and Inclusion in Totals

`getDeliveryIncompleteIssues` (non-cancelled deliveries) reports:

1. **Missing Proof of Delivery (POD):** any location without a POD; or, with no locations, `podStatus` not `Verified`.
2. Pending expenses (any of the eight fields, diesel included).
3. Pending store entry fees.
4. Missing delivery rate (null or ≤ 0).
5. Stored financial integrity issues.
6. **No driver assigned** (owned trucks only).

Supporting documents are optional.

A delivery is counted in aggregate revenue, expense, and profit totals only if `isDeliveryFinanciallyComplete` is true: it has no incomplete issues, a positive rate, known total expenses and net profit, no unknown expense or entry-fee statuses, and no integrity issues. Cancelled deliveries skip the POD and positive-rate checks (revenue may be ₱0) but still need every amount known.

## 7. Recording Windows and Backdating Requests

Dates use Philippine (Manila) time and the Philippine holiday calendar in `src/features/deliveries/philippine-calendar.ts`, which lists holidays for 2024–2027.

1. **Foundation boundary:** no delivery or finance date before **2024-01-01**.
2. **Deliveries:** non-admin users may record or edit deliveries dated within the rolling **3-working-day** window (today plus 3 previous working days; weekends and holidays skipped) and not in the future. Older dates require an approved delivery backdating request. Admin and Superadmin may use any date from 2024-01-01.
3. **Finance:** non-admin users with `finance:manage` may record or edit entries dated within the rolling **2-working-day** window (today plus 2 previous working days). Older dates require an approved finance backdating request. Edits check both the existing and the new date.
4. **Requests flow:** outside the window, the form's main button becomes **Send Request**. It submits a reason and the proposed changes. Admins (`users:manage`) approve or reject.
   - Delivery requests are visible only to users with `deliveries:edit`.
   - Finance requests are visible only to users with `finance:manage`.
   - Other roles get `403`.
5. Request storage: the `backdating_tickets` table in Supabase mode; in-memory plus `.routex-runtime/*.json` in preview mode.

## 8. Delivery Import Duplicates

1. Rows whose waybill already exists, or appears earlier in the same file, are `duplicate` and skipped.
2. Rows without a waybill are compared by fingerprint (`deliveryDate`, `plateNumber`, `clientName`, `deliveryRate`, `tripNumber`, sorted location names) against existing deliveries and earlier rows.
3. `2ND TRIP` / `SECOND TRIP` markers give distinct `tripNumber`s, so second trips are not duplicates.
4. **Auto-Fill Missing Waybills** never generates a waybill for a duplicate row.

## 9. Company Finance

1. Entries are recorded one at a time on `/finance`: amount (> 0), date, description, optional notes, and type.
2. Type is **Incoming** (category "Company Revenue") or **Outgoing** (category "Company Expenses"). There is no pending state.
3. There is no finance spreadsheet import (removed December 2026). The `source_sheet`, `source_row`, and `source_ref` columns remain for previously imported data.

## 10. Documents

1. Location-level POD documents (`POST /api/deliveries/documents`): PDF, JPEG, PNG, WebP, up to 10 MB.
2. Delivery-level supporting documents (`POST /api/deliveries/supporting-documents`): up to 15 MB. These are optional for completeness.
3. Documents attach to a delivery or one of its locations, never to individual drop-offs.

## 11. Profitability Formulas

| Measure | Formula |
| :--- | :--- |
| Trip expenses | Σ the eight expense fields, `null` if any is unknown |
| Delivery net profit | Revenue − trip expenses |
| Profit margin | Net profit ÷ revenue × 100; `null` when revenue is 0 or net profit is null |
| Truck profitability | Σ revenue and Σ trip expenses of that plate's **finalized** trips, cancelled ones included. Company finance entries are never allocated to trucks. Unfinalized revenue is shown separately as "+ ₱X pending". |
| Dashboard totals | See [12 — Reporting & Calculations](./12-reporting-and-calculations.md) §2. Revenue includes Incoming company finance entries; expenses include Outgoing entries. |
