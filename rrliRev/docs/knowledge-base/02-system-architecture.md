# Knowledge Base: 02 — System Architecture

> **Last verified against code:** 2026-12-03

---

## 1. Overview

RouteX is a single Next.js 16 (App Router, Turbopack) application written in TypeScript with React 19. Pages and Route Handlers live in `src/app/`; domain logic lives in `src/features/`; authentication, configuration, and Supabase clients live in `src/lib/`.

```mermaid
flowchart TD
    Browser["Browser (React 19 client components)"]
    Proxy["src/proxy.ts (Next 16 request proxy)\nsession check + route permission"]
    Pages["Workspace pages\nsrc/app/(workspace)/*"]
    API["Route Handlers\nsrc/app/api/*"]
    Auth["src/lib/auth\nserver-session, rbac, route-policy"]
    Domain["src/features/*\ndelivery, finance, reports, archive domains"]
    Supa["Supabase\nPostgres + RLS, Storage, Auth"]
    Mock["Preview mode\nsmall-mock fixture, in-memory stores,\n.routex-runtime/*.json, localStorage"]

    Browser --> Proxy --> Pages
    Proxy --> API
    Pages --> Auth
    API --> Auth --> Domain
    API -->|isSupabaseConfigured| Supa
    API -->|otherwise| Mock
```

## 2. Request Path

1. **Proxy (`src/proxy.ts`):** runs on every non-static request. In Supabase mode it calls `supabase.auth.getUser()` and loads the user's `user_profiles` row (cached for 10 seconds; `invalidateProxyProfileCache()` clears it). In preview mode it verifies the signed `routex_verified_session` cookie. Unauthenticated page requests are redirected to `/login?next=…`; unauthenticated API requests receive `401`. Pages the role cannot access are redirected.
2. **Route policy (`src/lib/auth/route-policy.ts`):** `getRequiredPermissionForPath()` maps each path to the permission it requires (for example `/deliveries/new` → `deliveries:create`, `/deliveries/import` → `imports:upload`, `/user-management` and `/permissions` → `users:manage`).
3. **Workspace shell (`src/components/workspace-shell.tsx`):** the `(workspace)` layout calls `requireAuthenticatedActor()`. Users who must change their password or have no security question are redirected to `/initial-setup`. The shell mounts the auth context, global date-range provider, sidebar, and footer. Pages render only `<OperationalTopbar />` and their content.
4. **Route Handlers:** every handler calls `verifyServerPermission(permission)` (or `verifySuperadminOnly()`) from `src/lib/auth/server-session.ts` before doing work, then branches on `isSupabaseConfigured()`.

## 3. Layers

| Layer | Location | Responsibility |
| :--- | :--- | :--- |
| Presentation | `src/app/(workspace)`, `src/app/login`, `src/app/initial-setup`, `src/components` | Pages, modals, tables, filters. Shared primitives in `src/components/ui/` and `src/components/*` (`RoundedSelect`, `TablePagination`, `GlobalDateRangePicker`, `DeliveryNavigator`, …). |
| Styling | `src/app/globals.css` plus `src/styles/*.css`, all imported in `src/app/layout.tsx` | Global CSS only. CSS Modules are not used. |
| Security | `src/lib/auth` | RBAC (`rbac.ts`), path policy, sessions, Argon2id hashing, local account store, departments, permission engine. |
| Domain | `src/features/deliveries`, `finance`, `dashboard`, `reports`, `archive`, `audit`, `permissions`, `users` | Financial rules, completeness checks, import parsing, report building, export packaging. |
| Data access | `src/features/deliveries/server/delivery-repository.ts`, `src/features/finance/server/company-expense-repository.ts`, `src/lib/auth/server-account-store.ts`, `src/lib/audit/server-audit-store.ts` | Supabase queries, or preview-mode stores. |

## 4. Dual-Mode Storage

| Concern | Supabase mode | Preview mode |
| :--- | :--- | :--- |
| Deliveries | `deliveries`, `delivery_dropoffs`, read through the `delivery_ledger` view | `small-mock-database.ts` + `small-mock-repository.ts` (in-memory), browser `localStorage` for client-side edits |
| Company finance | `company_expenses` | In-memory store seeded from `SMALL_MOCK_COMPANY_EXPENSES` (`company-expense-repository.ts`) |
| Backdating requests | `backdating_tickets` table | In-memory store persisted to `.routex-runtime/*.json` (git-ignored) |
| Documents and truck photos | Private Storage bucket `delivery-documents` with signed URLs | Generated SVG POD previews; truck photos under `data/truck-photos/` (git-ignored) |
| Accounts and sessions | Supabase Auth + `user_profiles` | `server-account-store.ts` (Argon2id hashes) + HMAC-signed `routex_verified_session` cookie |
| Audit log | `audit_logs` table (written with the service-role client) | In-memory audit store (`src/lib/audit/server-audit-store.ts`) |

Browser-side state changes are broadcast within the app with window events, for example `BROWSER_PREVIEW_DELIVERIES_CHANGED`, `BROWSER_PREVIEW_TRUCKS_CHANGED`, `BROWSER_CREW_STATUS_CHANGED`, `ROUTEX_COMPANY_EXPENSES_CHANGED`, `ROUTEX_EXPORT_REQUESTS_CHANGED`, and `ROUTEX_ARCHIVE_MACHINE_CHANGED`.

Some read handlers (for example `GET /api/deliveries`) fall back to the bundled fixture when Supabase reports that a table or view is missing. They return `source: "bundled-mock"` and a `fallbackNotice` in that case.

## 5. Key Flows

### Recording a delivery

```mermaid
sequenceDiagram
    autonumber
    actor Ops as Operations user
    actor Admin as Admin
    participant Form as /deliveries/new
    participant Req as /api/deliveries/backdating-tickets
    participant API as POST /api/deliveries

    Ops->>Form: Enter trip, locations, crew, expenses
    alt Date before 2024-01-01
        Form-->>Ops: Rejected (foundation boundary)
    else Older than 3 working days, no approved request
        Form-->>Ops: "Send Request" instead of save
        Ops->>Req: Create request (reason + proposed record)
        Admin->>Req: Approve or reject
    end
    Form->>API: Submit
    API->>API: Validate crew, waybill uniqueness, date window
    API-->>Form: Stored with financialState derived from expenses
```

### Editing a delivery

`/deliveries/[id]/edit` reuses the `/deliveries/new` form in edit mode. It sends `PATCH /api/deliveries` with `expectedVersion`; if the stored version differs the API returns `409 VERSION_CONFLICT` and the form shows the server message.

### Archive Machine

Users can load an exported RouteX archive (JSON or XLSX, see `public/samples/routex-test-archive-2025.json`) into the browser to browse historical data. The snapshot is kept in `localStorage` (`src/features/archive/archive-machine.ts`, banner in `src/components/archive-machine-banner.tsx`) and is read by the Deliveries and POD Documents pages while active.
