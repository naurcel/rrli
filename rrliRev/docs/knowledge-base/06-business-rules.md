# Knowledge Base: 06 — Business Rules & Financial Integrity

> **Document Status:** `[Authoritative Rules]`  
> **Authority Level:** Authoritative Specification  
> **Master Source of Truth:** [`../CENTRAL_REQUIREMENTS_AND_SYSTEM_DESIGN.md`](../CENTRAL_REQUIREMENTS_AND_SYSTEM_DESIGN.md)  
> **Last Verified:** November 2026  
> **Location:** `rrliRev/docs/knowledge-base/06-business-rules.md`

---

## 1. Canonical Terminology Standards

RouteX enforces standard business language across all UI elements, database columns, and reports:

| Canonical Term | Acceptable Context | Strictly Prohibited Synonyms |
| :--- | :--- | :--- |
| **"Revenue"** | Standard UI (cards, table headers, badges) | "rate", "billing", "sales", "gross revenue" |
| **"Delivery Revenue"** | Formal reports, legal documents, contracts | "billing amount", "gross sales" |
| **"Expenses"** | Standard UI (cards, table headers, badges) | "operational costs", "fleet overhead" |
| **"Trip Expenses"** | Formal breakdown (Diesel + Tolls + Crew + Other) | "delivery overhead", "stop costs" |
| **"Locations"** | Stores, branches, or depots visited | "waypoints", "deliveries" |
| **"Stops / Drop-offs"** | Numeric count of drop-offs at a location | "stopovers", "deliveries" |
| **"Net Profit"** | Profit after all attributable expenses | "net income", "margin value" |
| **"Profit Margin"** | Net profit percentage of revenue | "margin", "markup", "profit percent" |
| **"POD Attached"** | Document uploaded and attached | "Verified", "Confirmed" |
| **"Missing POD"** | Document outstanding | "Pending Verification", "Unverified" |
| **"Requests"** | Backdating request queue and modal | "Tickets", "Backdating Tickets" |

---

## 2. Delivery & Trip Architecture Invariants

1. **One Delivery Equals One Trip Record:**
   - A delivery record in RouteX represents a vehicular run.
   - **Owned Trucks:** Identified by **Waybill Number** (`waybillNumber`), **Delivery Date**, and **Truck Plate** (`plateNumber`). Both Waybill and Truck are strictly required.
   - **Subcontracted Trucks (Subcons):** Identified primarily by **Truck Plate** (`plateNumber`). Only the Truck is strictly required upon recording. If the waybill is not yet issued or known, the system automatically assigns a provisional identifier (e.g., `WB-SUBCON-XXXX`), which can be updated later.
2. **Daily Trip Records & Delayed Operational Fields:**
   - Deliveries may be recorded during initial vehicle rollout for daily trip tracking (before the trip has finished) or before final accounting paperwork is returned.
   - **Delayed / Pending Fields:**
     - Client name
     - Driver and Helper(s) assignment
     - Origin depot / warehouse
     - Route locations & store drop-offs
     - Delivery revenue rate (defaults to ₱0 until confirmed)
     - Trip expenses (diesel, toll gate receipts, allowances, entry fees, and other expenses)
   - Any delivery with missing rates, unresolved/unknown expenses, or unsubmitted PODs is classified with `financialState = 'incomplete'`.
   - **Zero Financial Distortion Guarantee:** Deliveries in the `incomplete` financial state **MUST BE STRICTLY EXCLUDED** from aggregate revenue, expense, and net profit KPI totals across the Dashboard, Truck Profitability, and Finance overviews until dispatchers or accounting confirm all outstanding receipts and rates, promoting the trip to `finalized`.
3. **Locations and Numeric Stop Counts (No Individual Stop Records):**
   - A delivery can have one or more **Locations**.
   - Each Location stores:
     - Location Name
     - Location Address
     - Numeric count of stops/drop-offs (`dropoffCount`)
   - **Do not create individual stop/drop-off records**, forms, or database rows.
   - The total stop/drop-off count is derived as the sum across locations:
     $$\text{Total Stops / Drop-offs} = \sum_{i=1}^{N} \text{Location}_i.\text{dropoffCount}$$
4. **No Revenue/Expense Duplication Across Locations:**
   - Trip Revenue and Trip Expenses belong to the overall delivery trip. They must **never** be multiplied across locations.
5. **Operational Window & Progressive Finalization:**
   - RouteX supports progressive data entry: operations can record the daily trip rollouts with minimal fields, and then edit the record as drivers return receipts, waybills, and POD documents.

---

## 3. Fleet & Truck Registration Rules

1. **Plate Matching:** Every delivery is attributed to a registered truck by plate number.
2. **Automatic Truck Registration on Import:**
   - If an imported spreadsheet contains a plate number not present in the truck registry, the system **automatically registers the truck** using available spreadsheet details.
   - Missing fields remain blank or use appropriate defaults.
   - The import does not require additional truck information or pre-registration to proceed.
3. **Ownership Differentiation:**
   - **Owned Trucks:** Complete operational tracking (diesel, tolls, crew pay, itemized expenses). Detected via **Yellow** plate cell highlight, explicit labels, or itemized owned expense context.
   - **Subcontracted Trucks:** Simplified financial structure (single subcontractor expense amount). Detected via **Blue** plate cell highlight, explicit labels, or subcontractor expense context.
   - **Uncertain Ownership:** Unhighlighted and unidentified trucks are never silently defaulted to `Owned`; they are flagged for manual confirmation in the import preview, while existing registered trucks preserve their established ownership.
4. **Temperature-Based Storage Classification:**
   - Centralized thresholds classify trucks without interpolation: **Freezer** (`-25°C` to `-15°C`), **Chilled** (`0°C` to `8°C`), **Dry** (`15°C` to `25°C`).
   - Missing, invalid, or out-of-range temperatures resolve to `Unknown` and are flagged for manual review; existing registered trucks retain their established classification unless explicitly changed.

---

## 4. Employee Identification & Crew Assignment Rules

1. **Unique Employee ID/Code:**
   - Every driver and helper has a unique, non-null Employee ID (`employeeCode`, e.g., `DRV-01`, `HLP-01`).
2. **Crew Dropdown Display Format:**
   - Dropdown options display: `Name [Employee ID] · Role`.
3. **Cross-Role Flexibility:**
   - Drivers are selectable as helpers on delivery trips.
4. **Crew Quotas per Delivery:**
   - Exactly **one (1) Driver** per delivery.
   - **One to two (1–2) Helpers** per delivery (minimum 1, maximum 2).
5. **Conflict Prevention:**
   - **Same Delivery:** An employee cannot be assigned to multiple roles on the same trip.
   - **Same Date:** An employee cannot be assigned to multiple delivery trips on the same calendar date. The UI surfaces a schedule conflict warning if an employee is already booked.
6. **Manual Daily Rates:**
   - Daily rates and allowances are entered manually per trip. No automated labor cost calculations.
7. **Permanent Deletion & Historical Integrity:**
   - Deleting an employee removes them from active lists and future dropdowns, but **preserves their name and attribution in all historical deliveries and audit logs**.

---

## 5. Expense Tracking & Financial Integrity Invariants

### A. Owned vs. Subcontracted Expense Interfaces
- **Owned Trucks:** Itemized expense entries (`description` + `amount`) with Add/Remove rows, plus **one general delivery notes field** (`notes`). No per-expense notes.
- **Subcontracted Trucks:** **One total subcontractor expense amount** (`subcontractorExpense`). Itemized fuel and crew daily rates are omitted.

### B. The Unknown Expense Invariant (Zero-Tolerance)
- An expense marked `unknown` represents an unresolved operational liability.
- **NEVER SILENTLY ZERO AN UNKNOWN EXPENSE.**
- Deliveries containing one or more `unknown` expenses are marked `financialState = "incomplete"`.

### C. Exclusion from Aggregate KPI Totals
- Deliveries in the `incomplete` financial state **MUST BE STRICTLY EXCLUDED** from aggregate revenue, expense, and profit KPI calculations across the Dashboard, Truck Profitability, and Finance overviews until finalized.
- Incomplete trips display warning badges indicating that financial resolution is required.

### D. Automatic Financial Resolution
- There is no separate "Finalize Financials" button. Dispatchers simply edit the delivery to confirm unknown amounts; the system automatically promotes the delivery to `finalized`.

---

## 6. Operational Recording Windows & Backdating Requests

1. **Company Foundation Boundary (2024):**
   - RRLI was founded on **January 1, 2024**. No records may precede `2024-01-01`.
2. **Deliveries — Rolling 3-Working-Day Window:**
   - Operations staff (`deliveries:create` + `deliveries:edit`) can record or edit deliveries within a rolling **3-working-day** Philippine calendar window (`getDeliveryDateWindow(ref, 3)`).
   - Any trip recorded or edited past 3 working days requires an **Approved Delivery Backdating Ticket**.
3. **Finance — Rolling 1-Working-Day Window:**
   - Finance staff (`finance:manage`) can record or edit company finance transactions within a rolling **1-working-day** Philippine calendar window (today + previous working day).
   - Any transaction recorded or edited past 1 working day requires an **Approved Finance Backdating Ticket**.
4. **Backdating Requests Queues & "Send Request" Edit Flow:**
   - **Deliveries & Finance Edit Forms:** When a non-admin user edits (or records, for deliveries) a record that falls outside the rolling window, the primary action button becomes **Send Request** instead of **Save Changes**, requiring a documented justification reason and automatically capturing a `proposedChanges` diff (`from → to`).
   - **Deliveries Requests:** Visible only to users who can edit deliveries (`admin`, `operations`); view-only roles cannot see or query `/api/deliveries/backdating-tickets`. The **Requests** header button displays a pending count badge and opens the Requests Queue (showing proposed changes and justification reasons).
   - **Finance Requests:** Visible only to users who can edit finance (`admin`, `finance`); view-only roles and `operations` cannot see or query `/api/finance/backdating-tickets`. The **Requests** header button displays a pending count badge and opens the Requests Queue.
   - System Admin (including `isSuperadmin`, `role === "admin"`, or `roles.includes("admin")`) reviews and approves or rejects requests and is exempt from both backdating window restrictions.

---

## 6B. Delivery Spreadsheet Import & Missing-Waybill Duplicate Rules

1. **Waybill & Trip-Fingerprint Duplicate Detection:**
   - Staged rows whose `waybillNumber` already exists in RouteX or earlier in the same batch are flagged as `duplicate` and skipped.
   - Staged rows with a **missing waybill** are additionally checked by normalized trip fingerprint (`deliveryDate`, `plateNumber`, `clientName`, `deliveryRate`, `tripNumber`, and sorted drop-off `storeName`s) against existing deliveries and earlier batch rows.
   - Multiple trips on the same truck and date (e.g., `2ND TRIP` indicators) receive distinct `tripNumber` values so second trips are not treated as duplicates of the first trip.
   - If a matching trip exists, the row is flagged as `duplicate` (referencing the matched waybill when available) and **Auto-Fill Missing Waybills** will **not** generate a waybill for it.

---

## 7. Company Finance Ledger Rules

1. **Direct Ledger Entry:** Company-wide operating expenses and income are recorded directly in `/finance` (the legacy `/finance/import` reference importer has been removed).
2. **Transaction Classification:** Every transaction is strictly classified as **Incoming** (`Company Income`) or **Outgoing** (`Company Expenses`), with no pending state.

---

## 8. Documents & Proof of Delivery (POD)

1. **Strict POD Requirement:**
   - Every non-cancelled delivery must have an uploaded Proof of Delivery (POD) on all location stops (or `podStatus === "Verified"` when no drop-offs exist).
   - Missing PODs flag the delivery as operationally incomplete (`Missing Proof of Delivery (POD)`), while financial completeness (`isDeliveryFinanciallyComplete`) remains strictly governed by financial fields.
2. **Two-Tier Association:**
   - **Delivery-Level Documents:** Attached to the overall trip (Master Waybill, Fuel Slip).
   - **Location-Level Documents:** Attached to a specific Location (Store POD, stamped invoice).
   - **No individual stop records** are created solely for document association.
3. **Storage Architecture (`[Planned Backend]`):**
   - Private Supabase Storage bucket (`routex-documents`) with 5-minute pre-signed URLs.

---

## 9. Profitability Formulas

### A. Owned Delivery Profitability
$$\text{Total Trip Expenses} = \sum \text{Itemized Expenses (Diesel, Tolls, Crew Rates, Allowances, Other)}$$
$$\text{Delivery Net Profit} = \text{Delivery Revenue} - \text{Total Trip Expenses}$$
$$\text{Profit Margin (\%)} = \left(\frac{\text{Delivery Net Profit}}{\text{Delivery Revenue}}\right) \times 100$$

### B. Subcontracted Delivery Profitability
$$\text{Delivery Net Profit} = \text{Delivery Revenue} - \text{Subcontractor Expense}$$
$$\text{Profit Margin (\%)} = \left(\frac{\text{Delivery Net Profit}}{\text{Delivery Revenue}}\right) \times 100$$

### C. Truck Profitability (Strict Isolation)
$$\text{Truck Revenue} = \sum \text{Finalized Delivery Revenue for Truck Plate}$$
$$\text{Truck Expenses} = \sum \text{Finalized Trip Expenses for Truck Plate}$$
$$\text{Truck Net Profit} = \text{Truck Revenue} - \text{Truck Expenses}$$
> [!IMPORTANT]
> Company-wide operating expenses are never allocated to individual trucks.

### D. Consolidated Company Profitability
$$\text{Company Net Profit} = \sum \text{Delivery Revenue} - \sum \text{Trip Expenses} - \sum \text{Company Operating Expenses}$$
$$\text{Company Profit Margin (\%)} = \left(\frac{\text{Company Net Profit}}{\sum \text{Delivery Revenue}}\right) \times 100$$
