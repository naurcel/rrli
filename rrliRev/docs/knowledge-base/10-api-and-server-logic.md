# Knowledge Base: 10 — API & Server Logic

> **Last verified against code:** 2026-12-03
> All handlers live under `src/app/api/` (28 route files). Each one checks the session and permission first, then branches on `isSupabaseConfigured()` (Supabase vs preview-mode stores).

---

## 1. Conventions

- **Responses:** JSON `{ ok: true, ... }` on success, `{ ok: false, code, message }` on failure.
- **Status codes:** `401` = no session, `403` = missing permission. Validation errors use `400` or `422`. `409 VERSION_CONFLICT` = optimistic-concurrency failure. Preview-only fallbacks return `source: "bundled-mock"`.
- **Auth helpers** (`src/lib/auth/server-session.ts`):
  - `verifyServerPermission(permission)` returns the actor or a 401/403 result.
  - `verifySuperadminOnly()` allows only the Superadmin.
  - `requireAuthenticatedActor()` is for pages.
- **Audit:** mutating handlers call `recordAuditEntry()` (`src/lib/audit/server-audit-store.ts`).

## 2. Endpoint Catalog

| Endpoint | Methods | Permission check | Notes |
| :--- | :--- | :--- | :--- |
| `/api/auth/login` | POST | public, rate limited | Body `{ username | email, password, rememberMe?, next? }`. Returns `{ ok, actor, redirectTo }`. Supabase Auth when configured; otherwise local accounts (non-production only). |
| `/api/auth/logout` | POST | — | Signs out of Supabase and clears `routex_verified_session`. |
| `/api/auth/me` | GET | signed in | Current actor. |
| `/api/auth/account` | POST | signed in | `action`: `change-username`, `update-contact`, `change-password`, `change-security-question`, `initial-setup`, `update-profile-photo`. |
| `/api/auth/backup-key` | GET, POST | signed in (POST needs the current password) | GET: status of your own backup key (active or not, generated and used timestamps; never the key or hash). POST: generate a new emergency backup key. |
| `/api/auth/forgot-password` | POST | public, rate limited | Security-question or backup-key recovery; single-use 15-minute recovery token. |
| `/api/deliveries` | GET | `deliveries:view` | `?id=` for one record, or list params: `q`, `clientId(s)`, `truckId(s)`, `status`, `financialState`, `podStatus`, `dateFrom`, `dateTo`, `sort`, `direction`, `page`, `pageSize`. |
| `/api/deliveries` | POST | `deliveries:create` | Validates crew (1 driver, 1–2 helpers, no duplicates), waybill uniqueness (`DUPLICATE_WAYBILL`), and the recording window. Generates `WB-SUBCON-…` for subcontracted trips without a waybill. |
| `/api/deliveries` | PATCH | `deliveries:edit` | Requires `expectedVersion`; returns `409 VERSION_CONFLICT` if stale. |
| `/api/deliveries` | DELETE | `deliveries:edit` + Admin/Superadmin | `?id=&expectedVersion=`; returns `409 VERSION_CONFLICT` if stale. |
| `/api/deliveries/summary` | GET | `profitability:view` | Profitability summary. |
| `/api/deliveries/import` | POST | `imports:upload` | Commits staged rows; auto-creates trucks, crew, and clients. |
| `/api/deliveries/import/undo` | POST | `imports:upload` | Rolls back an imported batch by waybill numbers. |
| `/api/deliveries/documents` | GET / POST | `pod:view` / `deliveries:edit` | Location POD files (PDF, JPEG, PNG, WebP ≤ 10 MB); 5-minute signed URLs. |
| `/api/deliveries/supporting-documents` | GET / POST | `deliveries:view` / `deliveries:edit` | Delivery-level files (≤ 15 MB). |
| `/api/deliveries/backdating-tickets` | GET; POST `action: "create"`; POST `action: "decide"` | `deliveries:edit`; `deliveries:edit`; `users:manage` | Delivery backdating requests. |
| `/api/finance/expenses` | GET / POST | `finance:view` / `finance:manage` | List params: `search`, `category`, `dateFrom`, `dateTo`, `sort`, `direction`, `page`, `pageSize`. POST enforces the 2-working-day window for non-admins (`FINANCE_DATE_OUTSIDE_WINDOW`). |
| `/api/finance/expenses/[id]` | GET / PUT / DELETE | `finance:view` / `finance:manage` / `finance:delete` | PUT checks the window on both the old and the new date. |
| `/api/finance/summary` | GET | `finance:view` | Finance totals. |
| `/api/finance/backdating-tickets` | GET; POST `create`; POST `decide` | `finance:manage`; `finance:manage`; `users:manage` | Finance backdating requests. |
| `/api/trucks` | GET / POST / PATCH / DELETE | `profitability:view` / `profitability:manage` (DELETE also Admin/Superadmin) | Truck registry. |
| `/api/trucks/photo` | GET / POST / DELETE | `profitability:view` / `profitability:manage` | Truck photos (Storage, 1-hour signed URLs; preview: `data/truck-photos/`). |
| `/api/drivers` | GET / POST / PATCH / DELETE | GET: `profitability:view` or `deliveries:view`; POST: `profitability:manage` or `deliveries:create`; PATCH, DELETE: `profitability:manage` | Crew roster. DELETE has no extra admin-only check. |
| `/api/users` | GET / POST / PATCH / DELETE | `users:manage` | Accounts, roles, departments, grants, restrictions; Superadmin protections (`SUPERADMIN_*` codes). |
| `/api/roles` | GET / POST / PATCH / DELETE | `settings:view` / `settings:manage` | Custom roles, stored in `public.custom_roles` in Supabase mode (memory only in preview). Returns 503 `ROLE_STORE_UNAVAILABLE` and undoes the change if the database write fails. |
| `/api/departments` | GET / POST / PATCH | `users:manage` / Superadmin / `users:manage` | Departments (in-memory store). |
| `/api/reports/export-requests` | GET / POST (`create`, `decide`, `download`) | Session + `canAccessDataExportTab`; create: `canRequestDataExports` (not Admins); decide: Admin/Superadmin; download: requester of an approved request, or Admin | Data export requests. GET returns all requests to Admins and only the caller's own to others. `503 EXPORT_REQUESTS_UNAVAILABLE` if the Supabase table is missing. |
| `/api/audit` | GET / DELETE | `users:view` / `users:manage` | Audit log. |
| `/api/admin/clear-data` | POST | `users:manage` + Superadmin | Clears deliveries, transactions, and backdating requests. |
| `/api/admin/override` | POST | Superadmin | Audited status overrides (`targetType`, `targetId`, `reason`). |
| `/api/admin/refresh-databases` | POST | Superadmin; disabled in production | Restores preview data. |

## 3. Concurrency and Idempotency

- Deliveries carry a `version`. PATCH and DELETE compare `expectedVersion` with the stored version and return `409 VERSION_CONFLICT` on mismatch.
- In Supabase mode, the `create_delivery_record` / `mutate_delivery_financials` RPCs and the `delivery_mutation_requests` table support atomic writes and idempotency keys.

## 4. Preview-Mode Behavior

- Reads use `listSmallMockDeliveryRecords()` and other in-memory stores; writes update those stores and are mirrored in the browser's `localStorage` by the client.
- Handlers that fail because a Supabase table or view is missing fall back to bundled data instead of returning `500`.
- Local accounts are seeded in `src/lib/auth/server-account-store.ts`; see [14 — Deployment & Maintenance](./14-deployment-and-maintenance.md) for test sign-ins.
