# Knowledge Base: 12 — Reporting & Calculations

> **Last verified against code:** 2026-12-03
> Sources: `src/features/deliveries/delivery-domain.ts`, `src/app/(workspace)/dashboard/page.tsx`, `src/features/dashboard/dashboard-kpi.ts`, `src/features/finance/company-expense-domain.ts`, `src/features/reports/report-engine.ts`, `report-template-types.ts`, `data-export-engine.ts`.

---

## 1. Delivery-Level Formulas

| Measure | Rule |
| :--- | :--- |
| Trip expenses | `calculateTripExpenseTotal`: sum of the eight expense fields; `not_applicable` counts as 0; returns `null` if any field is `unknown` or a confirmed amount is missing or negative. |
| Net profit | Revenue (`deliveryRate`) − trip expenses; `null` if expenses are `null`. |
| Profit margin | `calculateProfitMargin`: net profit ÷ revenue × 100; `null` when revenue is 0 or net profit is `null`. Negative margins are valid. |
| Total drop-offs | `getTripTotalDropoffs`: Σ `max(1, dropoffCount)` over locations. |

For subcontracted trucks the single subcontracted expense is stored in `otherExpenses`, so the same formula applies.

The SQL functions `calculate_delivery_expenses`, `resolved_expense_amount`, and `calculate_profit_margin` mirror these rules; CI checks parity with `supabase/tests/financial_integrity_parity.sql`.

## 2. Dashboard Totals (`/dashboard`)

For the active global date range:

```
Revenue   = Σ deliveryRate   of financially complete deliveries   + Σ Incoming company finance entries
Expenses  = Σ totalExpenses  of financially complete deliveries   + Σ Outgoing company finance entries
Profit    = Revenue − Expenses
Margin    = Profit ÷ Revenue × 100   (null when Revenue = 0)
```

- "Financially complete" = `isDeliveryFinanciallyComplete` (see [06](./06-business-rules.md) §6). Incomplete deliveries are excluded; cancelled ones are included once their amounts are known. Every report total (Revenue, Expense, Profitability, Activity, Trip Ledger, Daily Trip Report) uses this same check, so a trip missing a POD on any Location is listed as Incomplete and left out of totals.
- When the date range contains no deliveries, the delivery part falls back to the server summary (`persistedSummary`).
- **Top Client:** the client with the highest revenue (`calculateTopClient`).
- The "total stops" figure on the dashboard counts location rows (`dropoffs.length`), not Σ `dropoffCount`.

> `calculateCompanyProfitability()` in `company-expense-domain.ts` uses the same definition as the dashboard: Gross Inflow = delivery revenue + Incoming, Operating Outflow = delivery expenses + Outgoing, Net = Inflow − Outflow, margin over Inflow. It is used only by tests, including the SRS Appendix D sample computation (`src/features/reports/srs-appendix-d.test.ts`).

## 3. Truck Profitability

- `summarizeTruckProfitability` groups trips by normalized plate and includes only **finalized** trips with known revenue, expenses, and net profit, plus cancelled trips whose amounts are all known.
- Company finance entries are never allocated to trucks.
- Revenue of unfinalized trips is shown separately as "+ ₱X pending".

## 4. Reports Page (`/reports`)

Built-in templates (`BUILTIN_REPORT_TEMPLATES`):

| ID | Name | Delivery filter |
| :--- | :--- | :--- |
| `default-revenue` | Standard Revenue Report | financially complete only |
| `default-expenses` | Standard Expense Report | financially complete only |
| `default-profitability` | Standard Profitability Report (default selection) | financially complete only |
| `default-activity` | Standard Activity Report | all |
| `default-trip-ledger` | Delivery Trip Ledger | all |
| `default-daily-trip` | Daily Trip Report | all, single date |

- Templates filtered `finalized_only` use `isDeliveryFinanciallyComplete`.
- The **Daily Trip Report** uses one selected date instead of the global date range.
- `?tab=` / `?template=` query values select a template (for example `daily`, `ledger`, `revenue`).
- Tables show 10 rows per page; users with `reports:export` can export CSV/Excel; a print stylesheet is provided (`src/styles/print.css`).
- Only these six built-in templates exist; users cannot create, edit, or delete templates.

## 5. Data Export Packages (Settings → Export Data)

| Package (`DataExportPackageType`) | File |
| :--- | :--- |
| `datasets_csv` | CSV spreadsheets |
| `datasets_xlsx` | Excel workbook |
| `database_json` | JSON dump |
| `database_sql` | SQL dump |

- **Access:** Admin/Superadmin, Operations, Finance, or anyone with `reports:export` (`canAccessDataExportTab`).
- **Approval:** Admin/Superadmin download directly. Operations and Finance submit a request with a reason; an Admin approves or rejects it (`canApproveDataExports`, `canRequestDataExports`).
- **Storage:** requests are kept on the server and handled by `/api/reports/export-requests` (`src/features/reports/server/data-export-request-store.ts`): the `data_export_requests` table in Supabase mode, `.routex-runtime/data-export-requests.json` in preview mode. Every Admin sees every request from any computer. Nothing is pre-seeded.
- **Visibility:** Admins see all requests; anyone else sees only their own.
- **Download:** an approved request can be downloaded only by the account that submitted it (matched by account id), and every such download is audit-logged (`data_export.downloaded`). Requests, approvals, and rejections are audit-logged too. A request can be decided once.
- The file is generated in the browser from current data for the requested date range.
- **Not the same as Reports exports:** the Excel/CSV buttons on `/reports` export the report currently on screen and need only `reports:export`, with no approval step.
