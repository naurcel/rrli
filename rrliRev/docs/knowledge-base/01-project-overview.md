# Knowledge Base: 01 — Project Overview

> **Last verified against code:** 2026-12-03
> **Precedence:** When this document and the code disagree, the code is correct and this document must be updated.

---

## 1. What RouteX Is

**RouteX** is the internal system of **Redeemed Route Logistics Inc. (RRLI)**, a Philippine freight and refrigerated-transport carrier, for recording completed delivery trips and measuring their profitability. It covers:

- Delivery trip records with their locations and drop-off counts.
- Proof of Delivery (POD) and supporting documents.
- Truck and crew (driver/helper) registries.
- Delivery-level, truck-level, and company-level profitability.
- Company finance entries (company revenue and company expenses).
- Reports, data exports, user accounts, roles, and audit logs.

```mermaid
flowchart LR
    A["Completed trips"] --> B["Locations & drop-off counts"]
    B --> C["Crew & trip expenses"]
    C --> D["Delivery & truck profitability"]
    D --> E["Company finance, reports & exports"]
```

## 2. Problems It Addresses

1. Trips, crew assignments, and store drop-offs were spread across spreadsheets and paper waybills.
2. Client billing was delayed by missing signed POD receipts.
3. There was no per-truck view of revenue against trip expenses.
4. Records with unknown expenses were counted as zero, which inflated profit.

## 3. Scope

### In scope (implemented)

| Area | Where |
| :--- | :--- |
| Delivery ledger, details, recording, editing, Excel import | `/deliveries`, `/deliveries/[id]`, `/deliveries/[id]/edit`, `/deliveries/new`, `/deliveries/import` |
| Trucks, crew roster, truck profitability | `/truck-profitability`, `/truck-profitability/[plate]` (`/drivers` redirects here) |
| Company finance (revenue and expenses) | `/finance` |
| POD documents | `/pod-documents` |
| Reports (built-in templates, Daily Trip Report) | `/reports` |
| Data export packages, appearance, security, About | `/settings` |
| Users, roles, permissions, audit log | `/user-management`, `/permissions` |
| Backdating requests (deliveries and finance) | Requests modals on `/deliveries` and `/finance` |
| First-login password and security-question setup | `/initial-setup` |

### Out of scope

- Live GPS tracking or telematics.
- Dispatch routing or navigation.
- A customer-facing portal.
- Individual stop records: a location stores a numeric drop-off count only.

## 4. Users and Roles

| Role | Summary |
| :--- | :--- |
| **Superadmin** | A single account flagged `is_superadmin`. Has every permission and cannot be modified by other users. Only the Superadmin can grant or revoke the `admin` role. |
| **Admin** (`admin`) | Every permission, no recording-window limits from 2024-01-01 onward, approves requests, manages users. |
| **Operations** (`operations`) | Records and edits deliveries (3-working-day window), imports Excel, manages documents, trucks, and crew. View-only on Finance. |
| **Finance** (`finance`) | Manages entries on `/finance` (2-working-day window). View-only elsewhere. Can export reports. |
| **HR**, **Secretary**, **Customer Representative** | View-only. |

Admins can also create custom roles, assign users to departments, and grant or restrict individual permissions per user. See [07 — Roles & Permissions](./07-user-roles-and-permissions.md).

## 5. Runtime Modes

RouteX runs in one of two modes, chosen automatically by `isSupabaseConfigured()` (`src/lib/config/env.ts`):

1. **Supabase mode:** used when `NEXT_PUBLIC_SUPABASE_URL` and a publishable/anon key are set. Data lives in Supabase PostgreSQL with row-level security; files live in the private `delivery-documents` storage bucket; sign-in uses Supabase Auth.
2. **Database-free preview mode:** used when Supabase is not configured and `NODE_ENV` is not `production`. Data comes from the bundled fixture (`src/features/deliveries/small-mock-database.ts`), in-memory server stores, and browser `localStorage`; sign-in uses seeded local accounts. In production without Supabase, sign-in fails closed with `503`.

See [02 — System Architecture](./02-system-architecture.md).

## 6. Repository Layout

All application code, tests, and documentation live in `rrliRev/`. The Git repository root (`rrli/`) holds only the CI workflow, editor settings, and a pointer README. Superseded documents are in [`rrliRev/archive/`](../../archive/README.md) and are not authoritative.
