# Knowledge Base: 05 — Database Documentation

> **Last verified against code:** 2026-12-03
> **Source of truth:** the SQL in [`rrliRev/supabase/migrations/`](../../supabase/migrations/). The diagram below is a summary; the ERD file [`routex-erd.drawio`](./routex-erd.drawio) was last updated 2026-12-03 and covers every table in the migrations, including `backdating_tickets` and `data_export_requests`.

---

## 1. Relational Database Architecture Overview

RouteX runs on **Supabase PostgreSQL** (`public` schema). The schema is defined by 12 migrations in `rrliRev/supabase/migrations/`, applied in filename order:

| Migration | Purpose |
| :--- | :--- |
| `20261126000000_routex_clean_baseline.sql` | Consolidated baseline: all core tables, `delivery_ledger` view, RLS helpers, RPCs (`create_delivery_record`, `mutate_delivery_financials`, `auto_reconcile_delivery_financial_state`) |
| `20261126001000_fix_user_profiles_rls_recursion.sql` | Drop and recreate `user_profiles` policies without recursion |
| `20261126003000_fix_user_profiles_rls_permanently.sql` | Non-recursive `can_write_operations` / `can_write_finance` |
| `20261126010000_audit_logs.sql`, `20261126010100_grant_audit_logs.sql` | `audit_logs` table and grants |
| `20261126010200_relax_delivery_constraints_and_fix_rpc.sql` | Allows delayed fields: `client_id`, `origin`, `waybill_number` nullable; `delivery_rate >= 0` (default 0); fixes `create_delivery_record` |
| `20261130000000_harden_rls_and_user_profiles.sql` | Revokes `anon`, column-level grants and privileged-column trigger on `user_profiles`, RLS hardening |
| `20261201000000_restore_financial_parity_functions.sql` | `resolved_expense_amount`, `calculate_delivery_expenses`, `calculate_profit_margin` (checked by `supabase/tests/financial_integrity_parity.sql`) |
| `20261201010000_fix_security_definer_is_service_role.sql` | `is_service_role()` becomes `SECURITY INVOKER` so RLS sees the caller's role |
| `20261202000000_backdating_tickets.sql` | `backdating_tickets` table (service-role only) |
| `20261203000000_single_superadmin_index.sql` | Partial unique index: at most one `is_superadmin = true` profile |
| `20261204000000_data_export_requests.sql` | `data_export_requests` table (service-role only) |

`supabase/migrations_archive/` holds the 16 pre-consolidation migrations (Nov 1–25, 2026). They are not applied by the CLI; they are kept as history. Do not delete or edit applied migrations; add new ones instead.

Database-free preview mode (`small-mock-database.ts`) mirrors the main entities in development/test only.

### Tables defined but not used by the application code

The following tables exist in the baseline migration, but no code in `src/` or `scripts/` reads or writes them (as of 2026-12-03):

- `excel_import_batches` and `excel_import_rows`: delivery imports are written directly to `deliveries` and `delivery_dropoffs`.
- `client_document_requirements`.
- `custom_roles`: in Supabase mode, custom roles are stored in this table (`src/lib/auth/custom-role-db.ts`). The server keeps a cached copy (`custom-role-store.ts`) for permission checks. The cache refreshes from the table at most every 5 seconds, and also before every role change. Each role change is written to the table; if the write fails, the change is undone and the API returns 503 `ROLE_STORE_UNAVAILABLE`. In preview mode and tests, roles live only in memory.
- `user_department_memberships`: departments are still held in server memory (`src/lib/auth/department-store.ts`) in **both** modes, so they reset when the server restarts and are not shared between serverless instances.

They are kept because dropping database objects is outside a repository cleanup.

```mermaid
erDiagram
    departments ||--o{ user_department_memberships : contains
    user_profiles ||--o{ user_department_memberships : belongs_to
    user_profiles ||--o{ deliveries : created_or_finalized
    user_profiles ||--o{ delivery_documents : uploads_or_verifies
    user_profiles ||--o{ delivery_activity : performs
    user_profiles ||--o{ delivery_mutation_requests : initiates
    user_profiles ||--o{ excel_import_batches : imports_or_confirms
    user_profiles ||--o{ excel_import_rows : reviews

    clients ||--o{ client_document_requirements : defines
    clients ||--o{ deliveries : billed_for
    trucks ||--o{ deliveries : assigned_to
    employees ||--o{ deliveries : driver_or_helper

    deliveries ||--o{ delivery_dropoffs : contains
    deliveries ||--o{ delivery_documents : trip_attachments
    delivery_dropoffs ||--o{ delivery_documents : dropoff_attachments
    deliveries ||--o{ delivery_activity : logs
    deliveries ||--o{ delivery_mutation_requests : tracks_idempotency

    excel_import_batches ||--o{ excel_import_rows : contains

    user_profiles {
        uuid id PK
        text email UK
        text username UK
        text normalized_username UK
        text full_name
        text role
        text_arr roles
        boolean is_superadmin
        text designation
        boolean is_active
        boolean is_permanently_deleted
        boolean must_change_password
        text security_question
        text security_answer_hash
        text backup_key_hash
        text_arr custom_grants
        text_arr custom_restrictions
        text phone_number
        text avatar_url
        timestamptz created_at
        timestamptz updated_at
    }

    departments {
        text id PK
        text name
        text description
        text_arr default_permissions
        boolean is_archived
        timestamptz archived_at
    }

    custom_roles {
        text id PK
        text name
        text description
        text_arr permissions
        boolean is_enabled
        text created_by
    }

    user_department_memberships {
        uuid user_id PK
        text department_id PK
        timestamptz assigned_at
    }

    clients {
        uuid id PK
        text client_code UK
        text code
        text name UK
        boolean is_active
    }

    client_document_requirements {
        uuid id PK
        uuid client_id FK
        text document_key
        text label
        boolean is_required
        boolean is_active
    }

    trucks {
        uuid id PK
        text plate_number UK
        text truck_type
        text truck_temperature
        text storage_capability
        text ownership_type
        text rate_basis
        text provider
        text contact_person
        boolean is_active
    }

    employees {
        uuid id PK
        text employee_code UK
        text full_name
        text assignment_type
        text contact_number
        boolean is_active
    }

    deliveries {
        uuid id PK
        text waybill_number UK
        date delivery_date
        uuid client_id FK
        uuid truck_id FK
        uuid driver_id FK
        uuid helper_id FK
        text truck_ownership_snapshot
        text rate_basis
        text origin
        numeric distance_km
        numeric fuel_rate
        numeric delivery_rate
        numeric total_expenses
        numeric net_income
        numeric profit_margin
        text pod_status
        text delivery_status
        text financial_state
        integer version
        boolean recording_delayed
        uuid created_by FK
        uuid financial_finalized_by FK
    }

    delivery_dropoffs {
        uuid id PK
        uuid delivery_id FK
        integer sequence_number
        text store_name
        text destination_area
        integer dropoff_count
        numeric entry_fee
        text entry_fee_status
        boolean pod_submitted
        boolean supporting_docs_complete
        text delivery_status
        text document_ref
    }

    delivery_documents {
        uuid id PK
        uuid delivery_id FK
        uuid dropoff_id FK
        text requirement_key
        text label
        text status
        text storage_path
        text original_filename
        text mime_type
        bigint size_bytes
        uuid uploaded_by FK
        uuid verified_by FK
    }

    company_expenses {
        uuid id PK
        text description
        numeric amount
        date expense_date
        text category
        text transaction_type
        text source_sheet
        integer source_row
        text source_ref
        text notes
        text created_by
    }

    delivery_activity {
        uuid id PK
        uuid delivery_id FK
        text action
        uuid actor_id FK
        jsonb changes
        timestamptz occurred_at
        text reason
        integer previous_version
        integer resulting_version
    }

    delivery_mutation_requests {
        uuid idempotency_key PK
        text mutation_type PK
        uuid delivery_id FK
        uuid actor_id FK
        jsonb result
        timestamptz created_at
    }

    excel_import_batches {
        uuid id PK
        text original_filename
        text storage_path
        text status
        integer total_rows
        integer valid_rows
        integer error_rows
        uuid imported_by FK
        uuid confirmed_by FK
    }

    excel_import_rows {
        uuid id PK
        uuid batch_id FK
        integer row_number
        jsonb raw_values
        jsonb normalized_values
        jsonb validation_errors
        text review_status
        uuid reviewed_by FK
    }

    audit_logs {
        text id PK
        timestamptz occurred_at
        text actor_id
        text actor_email
        text action
        text entity_type
        text entity_id
        text summary
        jsonb changes
    }
```

---

## 2. Core Table Specifications & Constraints

### Identity, RBAC & Governance

- **`user_profiles`**: Linked 1:1 to `auth.users(id) ON DELETE CASCADE`. Holds `email`, `username`, `normalized_username`, `full_name`, `role`, `roles[]`, `is_superadmin`, `designation`, `is_active`, `is_permanently_deleted`, `deleted_at`, `deleted_reason`, `deleted_by`, `custom_grants[]`, `custom_restrictions[]`, `must_change_password`, `security_question`, `security_answer_hash`, `recovery_authorized_at`, `recovery_authorized_by`, `recovery_token_hash`, `recovery_expires_at`, `password_changed_at`, `backup_key_hash`, `backup_key_generated_at`, `backup_key_used_at`, `phone_number`, and `avatar_url`.
- **`departments`**: System departments (`id`, `name`, `description`, `default_permissions[]`, `is_archived`, `archived_at`).
- **`custom_roles`**: Admin-defined role templates (`id`, `name`, `description`, `permissions[]`, `is_enabled`, `created_by`).
- **`user_department_memberships`**: Composite PK `(user_id, department_id)` joining `user_profiles` and `departments`.
- **`audit_logs`**: Persistent audit trail (`id`, `occurred_at`, `actor_id`, `actor_email`, `action`, `entity_type`, `entity_id`, `summary`, `changes` JSONB).

### Master Data

- **`clients`**: Client companies (`id`, `client_code` unique, `code`, `name` unique, `is_active`).
- **`client_document_requirements`**: Per-client required POD/supporting docs (`client_id`, `document_key`, `label`, `is_required`, `is_active`; unique `(client_id, document_key)`).
- **`trucks`**: Fleet registry (`plate_number` unique, `truck_type` `'4-Wheeler' | '6-Wheeler' | '10-Wheeler'`, `truck_temperature`, `storage_capability`, `ownership_type` `'Owned' | 'Subcontracted'`, `rate_basis`, `provider`, `contact_person`, `is_active`).
- **`employees`**: Crew registry (`employee_code` unique, `full_name`, `assignment_type` `'Driver' | 'Helper'`, `contact_number`, `is_active`).

### Deliveries, Drop-offs & Documents

- **`deliveries`**: Central trip ledger (`waybill_number` unique, `delivery_date`, FKs to `clients`, `trucks` [`ON DELETE RESTRICT`], `driver_id`, `helper_id` [`ON DELETE SET NULL`], truck snapshots, `origin`, `distance_km`, `fuel_rate`, itemized expense amounts + `*_status` fields, `delivery_rate >= 0` (default 0; relaxed in `20261126010200`), nullable `client_id` / `waybill_number` / `origin` for delayed recording, `pod_status`, `delivery_status`, `version`, `financial_state` `'incomplete' | 'finalized'`, `recording_delayed`, `notes`).
  - **Generated Stored Columns:** `total_expenses`, `net_income`, and `profit_margin` are computed automatically by PostgreSQL from `delivery_rate` and the itemized expense columns.
- **`delivery_dropoffs`**: Ordered store stops (`delivery_id`, `sequence_number`, `store_name`, `destination_area`, `dropoff_count`, `entry_fee`, `entry_fee_status`, `pod_submitted`, `supporting_docs_complete`, `remarks`, `delivery_status`, `document_ref`; unique `(delivery_id, sequence_number)`).
- **`delivery_documents`**: Trip-level or dropoff-level attachments (`delivery_id`, nullable `dropoff_id`, `requirement_key`, `label`, `status`, `storage_path`, `original_filename`, `mime_type`, `size_bytes`, `verification_notes`, `uploaded_by`, `verified_by`).
- **`delivery_activity`**: Versioned trip change history (`delivery_id`, `action`, `actor_id`, `changes`, `occurred_at`, `reason`, `previous_version`, `resulting_version`).
- **`delivery_mutation_requests`**: Idempotency guard (`PK (idempotency_key, mutation_type)`, `delivery_id`, `actor_id`, `result`).

### Finance & Imports

- **`company_expenses`**: Non-trip operating income & expenses (`description`, `amount > 0`, `expense_date`, `category`, `transaction_type` `'Incoming' | 'Outgoing'`, `source_sheet`, `source_row`, `source_ref`, `notes`, `created_by`).
- **`excel_import_batches`** & **`excel_import_rows`**: Staged import batch tables (`raw_values`, `normalized_values`, `validation_errors`, `review_status`). Not used by the current import flow (see §1).
- **`backdating_tickets`**: Delivery and finance backdating requests (`id`, `domain` `delivery|finance`, `status` `pending|approved|rejected`, `requested_by_username`, `payload` JSONB, timestamps). RLS allows only `service_role`; the API reads and writes it with the service-role client (`src/lib/backdating/supabase-ticket-sync.ts`).
- **`data_export_requests`**: Settings → Export Data requests (`id`, `status` `pending|approved|rejected`, `package_type`, `requested_by_user_id`, `requested_by_username`, `payload` JSONB, timestamps). RLS allows only `service_role`; `anon` and `authenticated` have no grants. Used by `/api/reports/export-requests`.

### Views & RPCs

- **`public.delivery_ledger`**: Unified read view joining `deliveries` with `clients`, `trucks`, `employees`, and aggregated `delivery_dropoffs`.
- **Business Logic RPCs:** `create_delivery_record(...)` and `mutate_delivery_financials(...)` handle atomic trip creation, financial state resolution, and optimistic-concurrency version checks.
- **Financial parity functions:** `resolved_expense_amount`, `calculate_delivery_expenses`, `calculate_profit_margin` mirror the TypeScript rules; CI runs `supabase/tests/financial_integrity_parity.sql` against them.
- **Indexes of note:** `idx_user_profiles_single_superadmin` (unique partial index on `is_superadmin` where true).

---

## 3. Storage, Row-Level Security (RLS) & Column Protection

Hardened in [`20261130000000_harden_rls_and_user_profiles.sql`](../../supabase/migrations/20261130000000_harden_rls_and_user_profiles.sql) and verified by [`supabase/tests/rls_security_audit.sql`](../../supabase/tests/rls_security_audit.sql):

- **Anonymous (`anon`) Access Eliminated:** All `anon` privileges on tables, sequences, and functions in `public` (including default privileges) are revoked.
- **Non-Recursive Security Helpers (`search_path = public`):** `is_active_routex_user()` and `is_admin_or_superadmin()` are `SECURITY DEFINER`; `is_service_role()` is `SECURITY INVOKER` since `20261201010000`.
- **`user_profiles` Protection:**
  - `SELECT` restricted to `service_role` or the authenticated user's own active, non-deleted row (`id = auth.uid()`).
  - Column-level `SELECT` grant excludes `security_answer_hash`, `backup_key_hash`, `recovery_token_hash`, `recovery_expires_at`, `recovery_authorized_at`, `recovery_authorized_by`, `deleted_at`, `deleted_reason`, `deleted_by`, `password_changed_at`, `backup_key_generated_at`, and `backup_key_used_at`.
  - Column-level `UPDATE` grant for `authenticated` is restricted strictly to `full_name`, `phone_number`, `avatar_url`, and `updated_at`.
  - `BEFORE UPDATE` trigger `protect_user_profiles_privileged_columns()` blocks any non-`service_role` attempt to modify 26 privileged or auth-secret columns (`role`, `roles`, `is_superadmin`, `is_active`, `is_permanently_deleted`, `custom_grants`, `custom_restrictions`, `security_answer_hash`, `backup_key_hash`, etc.).
- **`audit_logs`:** `SELECT` restricted to `service_role` and `is_admin_or_superadmin()`; all writes restricted to `service_role`.
- **Operational Tables:** All `SELECT` policies require `is_active_routex_user()` (never `using (true)`); writes are enforced through role-checked server routes / RPCs.
- **Private Document Storage:** POD files, supporting documents, and truck photos are stored in the private Storage bucket `delivery-documents` and served only through authorized Route Handlers as signed URLs (5 minutes for POD documents, 1 hour for truck photos), with MIME type and size validation.
