# RouteX Documentation Index

> **Last verified against code:** 2026-12-03
>
> The code in `rrliRev/` is the source of truth. These documents describe it as it is. Superseded material lives in [`../archive/`](../archive/README.md) and is not authoritative.

## 1. Knowledge Base (`knowledge-base/`)

| Document | Contents |
| :--- | :--- |
| [01 — Project Overview](./knowledge-base/01-project-overview.md) | Purpose, scope, users, preview vs. Supabase mode |
| [02 — System Architecture](./knowledge-base/02-system-architecture.md) | Request proxy, route policy, workspace shell, dual-mode data flow, browser events |
| [03 — Technology Stack](./knowledge-base/03-technology-stack.md) | Next.js 16, React 19, TypeScript 5.9, Zod 4, Supabase, `xlsx`; directory map |
| [04 — System Modules](./knowledge-base/04-system-modules.md) | Every route, its permission, and what it does |
| [05 — Database Documentation](./knowledge-base/05-database-documentation.md) | Migrations, tables, functions, RLS, storage bucket |
| [06 — Business Rules](./knowledge-base/06-business-rules.md) | Deliveries, crew, expenses, completeness, recording windows, backdating requests |
| [07 — User Roles & Permissions](./knowledge-base/07-user-roles-and-permissions.md) | 6 roles + Superadmin, 22 permissions, capability matrix |
| [08 — Authentication & Security](./knowledge-base/08-authentication-and-security.md) | Sign-in modes, sessions, Argon2id, recovery, rate limits, RLS, uploads |
| [09 — UI/UX Guidelines](./knowledge-base/09-ui-ux-guidelines.md) | Summary rules; details in `design/` |
| [10 — API & Server Logic](./knowledge-base/10-api-and-server-logic.md) | All Route Handlers and their contracts |
| [11 — File Management](./knowledge-base/11-file-management.md) | POD and supporting documents, truck photos, storage |
| [12 — Reporting & Calculations](./knowledge-base/12-reporting-and-calculations.md) | Formulas, dashboard totals, truck profitability, reports, data export |
| [13 — Testing & QA](./knowledge-base/13-testing-and-quality-assurance.md) | Verification gates (415 tests), CI, coverage, smoke test |
| [14 — Deployment & Maintenance](./knowledge-base/14-deployment-and-maintenance.md) | Setup, environment variables, Supabase, Vercel, preview accounts, maintenance |

## 2. Design System (`design/`)

See [`design/README.md`](./design/README.md). It covers philosophy, tokens, layout, components, interaction and motion, typography, UI states, and frontend conventions.

## 3. Other References

- [`SMALL_MOCK_DATABASE.md`](./SMALL_MOCK_DATABASE.md): the preview/test fixture and the `seed:small-mock` script.
- [`../supabase/migrations/`](../supabase/migrations/): the database schema (applied in filename order).
- [`../AGENTS.md`](../AGENTS.md) and [`../CLAUDE.md`](../CLAUDE.md): contributor and AI-agent rules.

## 4. Archive

[`../archive/`](../archive/README.md) holds superseded requirements, progress reports, audits, design audits, and reference PDFs. They are kept for history only and may contradict the current code.
