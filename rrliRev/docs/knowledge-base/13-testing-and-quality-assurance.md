# Knowledge Base: 13 — Testing & Quality Assurance

> **Last verified against code:** 2026-12-03 — `npm test`: 418 tests, 35 suites, 55 test files, 0 failures.

---

## 1. Verification Gates

Run from `rrliRev/` before considering a change done:

```powershell
npm test            # all tests must pass, none skipped
npm run typecheck   # tsc --noEmit must exit 0
npm run build       # Next.js production build must succeed
```

There is no ESLint configuration in the project, so there is no lint gate.

CI (`.github/workflows/financial-integrity.yml` at the Git repository root) runs on every push and pull request:

1. **`verify` job (Node 22):** `npm install --ignore-scripts`, `npm run typecheck`, `npm test`, `npm run build`.
2. **`postgres-parity` job:** `supabase start` and `supabase db reset` (applies `supabase/migrations/`), then `psql` runs `supabase/tests/financial_integrity_parity.sql` (SQL vs TypeScript financial parity) and `supabase/tests/rls_security_audit.sql` (RLS and privilege isolation).

## 2. Test Runner

Tests use Node's built-in runner with type stripping, without Jest or Vitest:

```powershell
node --test --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON <files>
```

`npm test` runs an explicit list of files in `package.json`. **A new `*.test.ts` file only runs once it is added to that list.**

Some tests are "contract" tests that read source files as text (for example `multi-user-concurrency.test.ts` reads `src/components/edit-delivery-modal.tsx`; `shared-components.test.ts` reads `globals.css`). Renaming or deleting such files breaks those tests.

## 3. What Is Covered

| Area | Test files (under `src/`) |
| :--- | :--- |
| Auth, RBAC, sessions, security | `lib/auth/rbac`, `route-policy`, `session-guard`, `username-auth`, `security-adversarial`, `security-hardening`; `features/auth/backup-key-recovery`; `features/users/superadmin-authority` |
| Configuration and formatting | `lib/config/env`, `lib/format`, `lib/navigation/return-context` |
| Delivery domain and rules | `features/deliveries/delivery-domain`, `delivery-operational-rules`, `incomplete-detection-and-calculations`, `delivery-recording-policy`, `delivery-workflow`, `multi-user-concurrency`, `deletion-decisions` |
| Delivery data and UI contracts | `delivery-query`, `small-mock-database`, `small-mock-repository`, `delivery-form`, `delivery-layout`, `deliveries-page-improvements`, `delivery-details-navigation`, `delivery-breakdown-visualization`, `delivery-truck-picture`, `pod-display`, `inline-pod-and-supporting-docs` |
| Import | `delivery-import-parser`, `features/archive/archive-import` |
| Trucks and crew | `truck-management`, `truck-management-filtering`, `driver-management` |
| Finance | `features/finance/company-expense-domain`, `company-expense-repository`, `company-profitability-integration`, `finance-transaction-integrity`, `finance-recording-policy` |
| Dashboard and reports | `features/dashboard/dashboard-kpi`, `dashboard-header-actions`; `features/reports/report-customization`, `data-export-engine` |
| Audit | `features/audit/audit-ui`, `audit-security-and-sanitization`, `system-integrity-audit`, `post-implementation-regression` |
| UI components and styling | `components/global-date-range-picker`, `design-preferences`, `search-buffer`, `table-pagination`, `ui/shared-components`; `features/ui/ui-styling-and-layout-contracts`; `features/users/settings-profile-photo` |

## 4. Invariants with Regression Tests

- Unknown expenses are never treated as zero (`delivery-domain`, `incomplete-detection-and-calculations`, `post-implementation-regression`).
- Incomplete deliveries are excluded from totals (`dashboard-kpi`, `incomplete-detection-and-calculations`).
- 2024-01-01 foundation boundary and working-day windows (`delivery-recording-policy`, `finance-recording-policy`, `global-date-range-picker`).
- Truck profitability is isolated from company finance (`company-profitability-integration`).
- Crew composition and version conflicts (`multi-user-concurrency`, `delivery-workflow`).

## 5. Manual Smoke Test (preview mode)

To exercise every role against a local server without touching any Supabase project:

```bash
NEXT_PUBLIC_SUPABASE_URL= NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY= SUPABASE_SERVICE_ROLE_KEY= npx next dev -p 3100
```

Then sign in with the preview accounts in [14](./14-deployment-and-maintenance.md) §5. Empty values override `.env.local`, because Next.js does not replace variables that are already set.
